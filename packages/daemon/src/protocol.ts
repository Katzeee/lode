// Purpose: Defines the versioned local daemon protocol for Sync, Search, Handshake, Events, and App API messages.

import type { AppErrorPayload, AppMethod, AppMethodMap } from "@lode/app/contract";
import type { DocId, NodeAddress, RankedSearchEntry, SearchEntry, WorkspaceUpdate, WorkspaceVersion } from "@lode/core";
import type { Lease } from "@lode/store";
import daemonPackage from "../package.json" with { type: "json" };

export const protocolVersion = 4;
export const DAEMON_BUILD = `${daemonPackage.version}-p${protocolVersion}`;

export type ClientRole = "automation" | "interactive";

export type DaemonCapability = "sync" | "search" | "app" | "events" | "stream" | "dryRun";
export const DAEMON_CAPABILITIES: readonly DaemonCapability[] = ["sync", "search", "app", "events", "stream", "dryRun"];

export type MountedWorkspace = Readonly<{ id: DocId; directory: string }>;
export type Mount = { type: "mount"; directory: string; create?: { name: string } };
export type List = { type: "list" };
export type Attach = { type: "attach"; workspace: DocId };

export type Handshake = {
  type: "handshake";
  protocol: number;
  clientBuild?: string;
  clientRole?: ClientRole;
};

export type Shutdown = { type: "shutdown" };

export type DaemonInfo = Readonly<{
  protocol: number;
  build: string;
  ticket: string;
  generation: number;
  pid: number;
  profile: string;
  capabilities: readonly DaemonCapability[];
  uptimeMs: number;
  workspaces: readonly MountedWorkspace[];
  activeConnections: number;
}>;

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

export type AppRequest<M extends AppMethod = AppMethod> = {
  type: "app";
  id: string;
  requestId?: string;
  sessionId?: string;
  workspace: DocId;
  method: M;
  params: AppMethodMap[M]["params"];
  dryRun?: boolean;
  stream?: boolean;
  chunkSize?: number;
};

export type AppResultResponse =
  | {
      type: "appResult";
      id: string;
      ok: true;
      data: unknown;
      version: WorkspaceVersion;
    }
  | {
      type: "appResult";
      id: string;
      ok: false;
      error: AppErrorPayload;
    };

export type AppChunkResponse = {
  type: "appChunk";
  id: string;
  items: readonly unknown[];
  done: boolean;
  meta?: Readonly<Record<string, unknown>>;
  version?: WorkspaceVersion;
};

export type SubscribeRequest = {
  type: "subscribe";
  workspace?: DocId;
  sessionId?: string;
  excludeSelf?: boolean;
};
export type UnsubscribeRequest = { type: "unsubscribe"; workspace?: DocId };

export type UndoStateSummary = Readonly<{ canUndo: boolean; canRedo: boolean }>;

export type DaemonEvent =
  | Readonly<{
      kind: "workspaceChanged";
      workspace: DocId;
      version: WorkspaceVersion;
      undoState?: UndoStateSummary;
      sourceSessionId?: string;
    }>
  | Readonly<{ kind: "workspaceMounted"; workspace: MountedWorkspace }>;

export type EventNotification = { type: "event"; event: DaemonEvent };

export type Request =
  | WorkspaceRequest
  | Mount
  | List
  | Attach
  | Query
  | Handshake
  | Shutdown
  | AppRequest
  | SubscribeRequest
  | UnsubscribeRequest;

export type Opened = { type: "opened"; lease: Lease; updates: WorkspaceUpdate[]; version: WorkspaceVersion };
export type Ack = { type: "ack"; version: WorkspaceVersion; pull?: WorkspaceUpdate };

export type Response =
  | Opened
  | Ack
  | SearchResponse
  | AppResultResponse
  | AppChunkResponse
  | EventNotification
  | { type: "daemonInfo"; info: DaemonInfo }
  | { type: "shuttingDown" }
  | { type: "subscribed" }
  | { type: "unsubscribed" }
  | { type: "mounted" | "attached"; workspace: MountedWorkspace }
  | { type: "workspaces"; workspaces: MountedWorkspace[] }
  | { type: "refresh" }
  | { type: "released" }
  | { type: "error"; message: string };
