// Purpose: Defines the versioned workspace sync messages shared across the local channel.

import type { DocId, NodeAddress, RankedSearchEntry, SearchEntry, WorkspaceUpdate, WorkspaceVersion } from "@lode/core";
import type { Lease } from "@lode/store";

export const protocolVersion = 2;

export type MountedWorkspace = Readonly<{ id: DocId; directory: string }>;
export type Mount = { type: "mount"; directory: string; create?: { name: string } };
export type List = { type: "list" };
export type Attach = { type: "attach"; workspace: DocId };

export type Hello = {
  type: "hello";
  protocol: number;
  generation: number;
  version: WorkspaceVersion;
  token: string;
  peer?: number;
};

export type Sync = { type: "sync"; version: WorkspaceVersion; push?: WorkspaceUpdate };
export type Release = { type: "release" };
export type WorkspaceRequest = Hello | Sync | Release;
export type SearchQuery = {
  query: string;
  limit?: number;
} & (
  | { type: "searchNodes" }
  | { type: "searchTags"; host: NodeAddress }
  | { type: "searchMentions"; host: NodeAddress; parent?: NodeAddress }
);
export type SearchRequest = SearchQuery & { minVersion?: WorkspaceVersion };
export type Query = SearchRequest & { workspace: DocId };
export type SearchResult =
  | { status: "ready"; kind: "nodes"; version: WorkspaceVersion; entries: RankedSearchEntry[] }
  | { status: "ready"; kind: "tags"; version: WorkspaceVersion; entries: SearchEntry[]; canCreate: boolean }
  | { status: "ready"; kind: "mentions"; version: WorkspaceVersion; entries: SearchEntry[]; canCreate: boolean }
  | { status: "rebuilding" | "notCaughtUp" | "unavailable" };
export type SearchResponse = { type: "searchResult"; result: SearchResult };
export type Request = WorkspaceRequest | Mount | List | Attach | Query;

export type Opened = { type: "opened"; lease: Lease; updates: WorkspaceUpdate[]; version: WorkspaceVersion };
export type Ack = { type: "ack"; version: WorkspaceVersion; pull?: WorkspaceUpdate };
export type Response =
  | Opened
  | Ack
  | SearchResponse
  | { type: "mounted" | "attached"; workspace: MountedWorkspace }
  | { type: "workspaces"; workspaces: MountedWorkspace[] }
  | { type: "refresh" }
  | { type: "released" }
  | { type: "error"; message: string };
