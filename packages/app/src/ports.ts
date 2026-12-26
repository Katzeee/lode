// Purpose: Defines the search query port abstraction that decouples @lode/app use cases from transport and worker threads.

import type { RankedSearchEntry, WorkspaceVersion } from "@lode/core";

export type QueryPortSearchRequest = Readonly<{
  query: string;
  limit?: number;
  minVersion?: WorkspaceVersion;
}>;

export type QueryPortSearchResult =
  | Readonly<{ status: "ready"; version: WorkspaceVersion; entries: readonly RankedSearchEntry[] }>
  | Readonly<{ status: "rebuilding" | "notCaughtUp" | "unavailable" }>;

export type QueryPort = Readonly<{
  searchNodes(request: QueryPortSearchRequest): Promise<QueryPortSearchResult>;
}>;
