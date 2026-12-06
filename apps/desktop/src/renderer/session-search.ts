// Purpose: Queries the workspace index and resolves hits against the corresponding editable replica.

import { coversVersion, type NodeId, type NodeReference, type Workspace, type WorkspaceVersion } from "@lode/core";
import type { SearchQuery, SearchResult } from "@lode/daemon/protocol";
import type { WorkspaceConnection } from "../bridge.ts";

export type SearchHit = NodeReference & { readonly version: WorkspaceVersion };
export type SearchTarget =
  { status: "opened"; workspace: Workspace; node: NodeId } | { status: "notCaughtUp" | "gone" };

const openTimeoutMs = 1500;

export async function queryWorkspace(
  connection: WorkspaceConnection,
  request: SearchQuery,
  minimum: WorkspaceVersion,
  signal?: AbortSignal,
): Promise<SearchResult> {
  if (signal?.aborted) {
    return { status: "unavailable" };
  }
  const id = crypto.randomUUID();
  const cancel = () => connection.cancelSearch(id);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await connection.search(id, { ...request, minVersion: minimum });
  } catch {
    return { status: "unavailable" };
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export async function resolveSearchHit(
  hit: SearchHit,
  readReplica: () => Workspace | undefined,
  sync: (timeoutMs: number) => Promise<boolean>,
  signal?: AbortSignal,
): Promise<SearchTarget> {
  const deadline = Date.now() + openTimeoutMs;
  // An outstanding Sync may have started before search saw the hit. Reuse it, then pull once if needed.
  for (let attempts = 2; ; attempts--) {
    const replica = readReplica();
    if (replica === undefined || signal?.aborted) {
      return { status: "notCaughtUp" };
    }
    if (hit.workspace !== replica.id || hit.version.id !== hit.workspace) {
      return { status: "gone" };
    }
    if (coversVersion(replica.version(), hit.version)) {
      return replica.canNavigateTo(hit.node)
        ? { status: "opened", workspace: replica, node: hit.node }
        : { status: "gone" };
    }
    const remaining = deadline - Date.now();
    if (attempts === 0 || remaining <= 0 || !(await sync(remaining))) {
      return { status: "notCaughtUp" };
    }
  }
}
