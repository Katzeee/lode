// Purpose: Manages per-connection Editor API dependency-tracked subscriptions, minimal patch delivery, and undo-group lifecycle.

import { LodeAppError, toAppErrorPayload } from "@lode/app/contract";
import type { DocId, TrackedRead, Workspace, WorkspaceVersion } from "@lode/core";
import type {
  EditorOutlineTreeData,
  EditorPatch,
  EditorQuery,
  EditorUpdateNotification,
  UndoStateSummary,
} from "./editor-contract.ts";
import { deepEqual, diffOutlineTreeData } from "./editor-outline-diff.ts";
import { executeEditorQuery } from "./editor-queries.ts";

export type EditorAuthorityAdapter = Readonly<{
  trackEditorRead<T>(read: (workspace: Workspace) => T): TrackedRead<T>;
  onReplicaReload(listener: () => void): () => void;
  beginUndoGroup(): () => void;
}>;

type ActiveEditorSub<A extends EditorAuthorityAdapter = EditorAuthorityAdapter> = {
  subId: string;
  epoch: number;
  workspace: DocId;
  authority: A;
  query: EditorQuery;
  tracked: TrackedRead<unknown>;
  stopTracked: () => void;
  stopReload: () => void;
  dirty: boolean;
  lastValue: unknown;
};

type ActiveUndoGroup = {
  end: () => void;
  stopReload: () => void;
};

export class EditorConnectionState<A extends EditorAuthorityAdapter = EditorAuthorityAdapter> {
  readonly #sendUpdate: (update: EditorUpdateNotification) => void;
  readonly #subs = new Map<string, ActiveEditorSub<A>>();
  readonly #undoGroups = new Map<string, ActiveUndoGroup>();
  #closed = false;

  constructor(sendUpdate: (update: EditorUpdateNotification) => void) {
    this.#sendUpdate = sendUpdate;
  }

  /** Subscribes `subId` to `query` on `authority`, returning the initial snapshot value. */
  subscribe(workspace: DocId, authority: A, subId: string, query: EditorQuery, epoch = 0): unknown {
    if (this.#closed) {
      throw new LodeAppError("CONFLICT", "Editor connection is closed");
    }
    const next = this.#createSub(workspace, authority, subId, query, epoch);
    const previous = this.#subs.get(subId);
    this.#subs.set(subId, next);
    if (previous !== undefined) {
      previous.stopTracked();
      previous.stopReload();
    }
    return next.lastValue;
  }

  /** Atomically replaces the query of an existing `subId`; if evaluating the new query throws, the old subscription stays live. */
  updateSubscription(
    subId: string,
    query: EditorQuery,
    epoch?: number,
  ): { workspace: DocId; authority: A; data: unknown } {
    if (this.#closed) {
      throw new LodeAppError("CONFLICT", "Editor connection is closed");
    }
    const existing = this.#subs.get(subId);
    if (existing === undefined) {
      throw new LodeAppError("NOT_FOUND", `Editor subscription "${subId}" does not exist`);
    }
    const nextEpoch = epoch ?? existing.epoch + 1;
    const next = this.#createSub(existing.workspace, existing.authority, subId, query, nextEpoch);
    this.#subs.set(subId, next);
    existing.stopTracked();
    existing.stopReload();
    return { workspace: existing.workspace, authority: existing.authority, data: next.lastValue };
  }

  /** Looks up the authority currently hosting `subId`, if subscribed. */
  authorityOf(subId: string): A | undefined {
    return this.#subs.get(subId)?.authority;
  }

  unsubscribe(subId: string): void {
    const existing = this.#subs.get(subId);
    if (existing === undefined) {
      return;
    }
    existing.stopTracked();
    existing.stopReload();
    this.#subs.delete(subId);
  }

  beginUndoGroup(groupId: string, authority: A): void {
    if (this.#closed || this.#undoGroups.has(groupId)) {
      return;
    }
    const end = authority.beginUndoGroup();
    const stopReload = authority.onReplicaReload(() => {
      const current = this.#undoGroups.get(groupId);
      if (current?.end === end) {
        current.stopReload();
        this.#undoGroups.delete(groupId);
      }
    });
    this.#undoGroups.set(groupId, { end, stopReload });
  }

  endUndoGroup(groupId: string): void {
    const group = this.#undoGroups.get(groupId);
    if (group !== undefined) {
      this.#undoGroups.delete(groupId);
      group.stopReload();
      group.end();
    }
  }

  /** Flushes any subscriptions invalidated by a commit or reload on `workspace`, emitting minimal patches or errors. */
  flushDirty(
    workspace: DocId,
    version: WorkspaceVersion,
    rev: number,
    undoState: UndoStateSummary,
    sourceSessionId?: string,
    sourceSeq?: number,
  ): void {
    if (this.#closed) {
      return;
    }
    for (const sub of this.#subs.values()) {
      if (sub.workspace !== workspace || !sub.dirty) {
        continue;
      }
      sub.dirty = false;
      try {
        const nextValue = sub.tracked.read();
        const patch = computeEditorPatch(sub.query, sub.lastValue, nextValue);
        if (patch === undefined) {
          continue;
        }
        sub.lastValue = nextValue;
        this.#sendUpdate({
          type: "editorUpdate",
          subId: sub.subId,
          subEpoch: sub.epoch,
          workspace,
          rev,
          patch,
          version,
          undoState,
          ...(sourceSessionId !== undefined ? { sourceSessionId } : {}),
          ...(sourceSeq !== undefined ? { sourceSeq } : {}),
        });
      } catch (error) {
        this.#sendUpdate({
          type: "editorUpdate",
          subId: sub.subId,
          subEpoch: sub.epoch,
          workspace,
          rev,
          error: toAppErrorPayload(error),
          version,
          undoState,
          ...(sourceSessionId !== undefined ? { sourceSessionId } : {}),
          ...(sourceSeq !== undefined ? { sourceSeq } : {}),
        });
      }
    }
  }

  dispose(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    for (const sub of this.#subs.values()) {
      sub.stopTracked();
      sub.stopReload();
    }
    this.#subs.clear();
    for (const group of this.#undoGroups.values()) {
      group.stopReload();
      try {
        group.end();
      } catch {
        // Ignore cleanup errors if authority already closed.
      }
    }
    this.#undoGroups.clear();
  }

  #createSub(workspace: DocId, authority: A, subId: string, query: EditorQuery, epoch: number): ActiveEditorSub<A> {
    const entry: ActiveEditorSub<A> = {
      subId,
      epoch,
      workspace,
      authority,
      query,
      tracked: undefined as unknown as TrackedRead<unknown>,
      stopTracked: () => {},
      stopReload: () => {},
      dirty: false,
      lastValue: undefined,
    };
    const bind = () => {
      entry.stopTracked();
      const tracked = authority.trackEditorRead((replica) => executeEditorQuery(replica, query));
      entry.tracked = tracked;
      entry.stopTracked = tracked.subscribe(() => {
        entry.dirty = true;
      });
    };
    try {
      bind();
      entry.lastValue = entry.tracked.read();
      entry.stopReload = authority.onReplicaReload(() => {
        bind();
        entry.dirty = true;
      });
    } catch (error) {
      entry.stopTracked();
      entry.stopReload();
      throw error;
    }
    return entry;
  }
}

export function computeEditorPatch(query: EditorQuery, previous: unknown, next: unknown): EditorPatch | undefined {
  if (query.kind === "outlineTree") {
    return diffOutlineTreeData(previous as EditorOutlineTreeData, next as EditorOutlineTreeData);
  }
  return deepEqual(previous, next) ? undefined : { kind: "full", data: next };
}
