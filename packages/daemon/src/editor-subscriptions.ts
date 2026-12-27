// Purpose: Manages per-socket Editor API dependency-tracked subscriptions, minimal patch delivery, and undo-group lifecycle on the daemon.

import type { Socket } from "node:net";
import { LodeAppError } from "@lode/app/contract";
import type { DocId, TrackedRead, WorkspaceVersion } from "@lode/core";
import type { EditorOutlineTreeData, EditorPatch, EditorQuery, UndoStateSummary } from "./editor-contract.ts";
import { diffOutlineTreeData } from "./editor-outline.ts";
import { executeEditorQuery } from "./editor-queries.ts";
import { sendEditorSafe } from "./editor-request.ts";
import type { Authority } from "./replica.ts";

export { handleEditorRequest } from "./editor-request.ts";

type ActiveEditorSub = {
  subId: string;
  workspace: DocId;
  authority: Authority;
  query: EditorQuery;
  tracked: TrackedRead<unknown>;
  stopTracked: () => void;
  stopReload: () => void;
  dirty: boolean;
  lastValue: unknown;
};

export class EditorConnectionState {
  readonly #socket: Socket;
  readonly #subs = new Map<string, ActiveEditorSub>();
  readonly #undoGroups = new Map<string, () => void>();
  #closed = false;

  constructor(socket: Socket) {
    this.#socket = socket;
  }

  /** Subscribes `subId` to `query` on `authority`, returning the initial snapshot value. */
  subscribe(workspace: DocId, authority: Authority, subId: string, query: EditorQuery): unknown {
    this.unsubscribe(subId);
    const entry = this.#createSub(workspace, authority, subId, query);
    this.#subs.set(subId, entry);
    return entry.lastValue;
  }

  /** Atomically replaces the query of an existing `subId` in place without losing the subscription slot. */
  updateSubscription(subId: string, query: EditorQuery): { workspace: DocId; authority: Authority; data: unknown } {
    const existing = this.#subs.get(subId);
    if (existing === undefined) {
      throw new LodeAppError("NOT_FOUND", `Editor subscription "${subId}" does not exist`);
    }
    const { workspace, authority } = existing;
    this.unsubscribe(subId);
    const next = this.#createSub(workspace, authority, subId, query);
    this.#subs.set(subId, next);
    return { workspace, authority, data: next.lastValue };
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

  beginUndoGroup(groupId: string, authority: Authority): void {
    if (this.#undoGroups.has(groupId)) {
      return;
    }
    const end = authority.beginUndoGroup();
    this.#undoGroups.set(groupId, end);
  }

  endUndoGroup(groupId: string): void {
    const end = this.#undoGroups.get(groupId);
    if (end !== undefined) {
      this.#undoGroups.delete(groupId);
      end();
    }
  }

  /** Flushes any subscriptions invalidated by a commit on `workspace`, emitting minimal patches immediately. */
  flushDirty(
    workspace: DocId,
    version: WorkspaceVersion,
    undoState: UndoStateSummary,
    sourceSessionId?: string,
    sourceSeq?: number,
  ): void {
    if (this.#closed || this.#socket.destroyed || !this.#socket.writable) {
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
        sendEditorSafe(this.#socket, {
          type: "editorUpdate",
          subId: sub.subId,
          workspace,
          patch,
          version,
          undoState,
          ...(sourceSessionId !== undefined ? { sourceSessionId } : {}),
          ...(sourceSeq !== undefined ? { sourceSeq } : {}),
        });
      } catch {
        // Subscription evaluation errors (e.g. deleted root node) are ignored; caller navigates or resubscribes.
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
    for (const end of this.#undoGroups.values()) {
      try {
        end();
      } catch {
        // Ignore cleanup errors if authority already closed.
      }
    }
    this.#undoGroups.clear();
  }

  #createSub(workspace: DocId, authority: Authority, subId: string, query: EditorQuery): ActiveEditorSub {
    const entry: ActiveEditorSub = {
      subId,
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
    bind();
    entry.lastValue = entry.tracked.read();
    entry.stopReload = authority.onReplicaReload(() => {
      bind();
      entry.dirty = true;
    });
    return entry;
  }
}

export function computeEditorPatch(query: EditorQuery, previous: unknown, next: unknown): EditorPatch | undefined {
  if (query.kind === "outlineTree") {
    return diffOutlineTreeData(previous as EditorOutlineTreeData, next as EditorOutlineTreeData);
  }
  return Object.is(previous, next) || JSON.stringify(previous) === JSON.stringify(next)
    ? undefined
    : { kind: "full", data: next };
}
