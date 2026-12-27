// Purpose: Buffers follow-up keystrokes, inline triggers, Enter, and blur/Escape cancellation during async draft materialization.

import type { NodeAddress } from "@lode/core/client";
import type { InlineSession } from "./inline-trigger.ts";
import type { LineDelta } from "./line-document.ts";

export type CreatedDraftNode = Readonly<{
  node: NodeAddress;
  key: string;
  canTag: boolean;
  canMention: boolean;
}>;

type PendingDraftSession = {
  key: string;
  caret: number;
  openInlineTrigger?: InlineSession;
  queuedDeltas: LineDelta[][];
  cancelled: boolean;
  enterRequested: boolean;
};

export type DraftMaterializeCallbacks = Readonly<{
  create: (delta: LineDelta[]) => Promise<CreatedDraftNode | undefined>;
  editText: (created: CreatedDraftNode, delta: LineDelta[]) => Promise<unknown>;
  handoff: (created: CreatedDraftNode, caret: number, openInlineTrigger?: InlineSession) => void;
  splitAfterHandoff: (created: CreatedDraftNode, caret: number) => void;
}>;

/**
 * Coordinates a single in-flight draft materialization so rapid follow-up edits, backspaces, inline
 * triggers, Enter, and blur/Escape cancellation resolve deterministically without duplicate nodes.
 */
export class PendingDraftCoordinator {
  #session: PendingDraftSession | undefined;

  cancel(key: string): void {
    if (this.#session?.key === key) {
      this.#session.cancelled = true;
    }
  }

  requestEnter(key: string): boolean {
    if (this.#session !== undefined && this.#session.key === key && !this.#session.cancelled) {
      this.#session.enterRequested = true;
      return true;
    }
    return false;
  }

  materialize(
    key: string,
    delta: LineDelta[],
    caret: number,
    openInlineTrigger: InlineSession | undefined,
    callbacks: DraftMaterializeCallbacks,
  ): void {
    const existing = this.#session;
    if (existing !== undefined && existing.key === key && !existing.cancelled) {
      existing.caret = caret;
      if (openInlineTrigger !== undefined) {
        existing.openInlineTrigger = openInlineTrigger;
      }
      existing.queuedDeltas.push(delta);
      return;
    }
    if (!delta.some((op) => "insert" in op && op.insert.length > 0)) {
      return;
    }
    const session: PendingDraftSession = {
      key,
      caret,
      openInlineTrigger,
      queuedDeltas: [],
      cancelled: false,
      enterRequested: false,
    };
    this.#session = session;
    void callbacks.create(delta).then(async (created) => {
      try {
        if (created === undefined) {
          return;
        }
        while (session.queuedDeltas.length > 0) {
          const nextDelta = session.queuedDeltas.shift()!;
          await callbacks.editText(created, nextDelta);
        }
        if (session.cancelled) {
          return;
        }
        callbacks.handoff(created, session.caret, session.openInlineTrigger);
        if (session.enterRequested) {
          callbacks.splitAfterHandoff(created, session.caret);
        }
      } finally {
        if (this.#session === session) {
          this.#session = undefined;
        }
      }
    });
  }
}
