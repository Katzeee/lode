// Purpose: Holds the thin multi-workspace lookup (`EditorSpace`), search result types, and save-status aggregation helper.

import type { DocId, NodeId, RankedSearchEntry, WorkspaceVersion } from "@lode/core/client";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { INITIAL_SAVE_STATUS, type SaveStatus } from "./session-status.ts";

export type SearchHit = Readonly<{
  workspace: DocId;
  node: NodeId;
  version: WorkspaceVersion;
}>;

export type SearchTarget = Readonly<{ status: "ready"; node: NodeId }> | Readonly<{ status: "gone" }>;

export type WindowSearch = {
  entries: (RankedSearchEntry & SearchHit)[];
  pending: boolean;
  unavailable: boolean;
};

/** Thin multi-workspace lookup replacing Core's CRDT-bearing `NodeSpace` in the renderer. */
export class EditorSpace {
  readonly root: EditorWorkspace;
  readonly #workspaces = new Map<DocId, EditorWorkspace>();

  constructor(root: EditorWorkspace) {
    this.root = root;
    this.#workspaces.set(root.id, root);
  }

  mount(workspace: EditorWorkspace): void {
    this.#workspaces.set(workspace.id, workspace);
  }

  unmount(id: DocId): void {
    if (id !== this.root.id) {
      this.#workspaces.delete(id);
    }
  }

  workspace(id: DocId): EditorWorkspace | undefined {
    return this.#workspaces.get(id);
  }

  workspaces(): readonly EditorWorkspace[] {
    return [...this.#workspaces.values()];
  }
}

export function aggregateStatus(statuses: Iterable<SaveStatus>): SaveStatus {
  const values = [...statuses];
  if (values.length === 0) {
    return INITIAL_SAVE_STATUS;
  }
  const consecutiveFailures = values.reduce((max, item) => Math.max(max, item.consecutiveFailures), 0);
  const lastError = values.find((item) => item.lastError !== undefined)?.lastError;
  return {
    connected: values.every((item) => item.connected),
    saving: values.some((item) => item.saving),
    pendingChanges: values.some((item) => item.pendingChanges),
    consecutiveFailures,
    failed: values.some((item) => item.failed),
    lastError,
  };
}
