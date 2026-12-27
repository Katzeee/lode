// Purpose: Defines the versioned local daemon protocol for Handshake, Search, Events, App API, and Kernel Editor API messages.

import type { AppErrorPayload, AppMethod, AppMethodMap } from "@lode/app/contract";
import type { DocId, NodeAddress, RankedSearchEntry, SearchEntry, WorkspaceVersion } from "@lode/core/client";
import daemonPackage from "../package.json" with { type: "json" };
import type { EditorRequest, EditorResponse, EditorUpdateNotification, UndoStateSummary } from "./editor-contract.ts";

export type {
  EditorCommand,
  EditorCommandKind,
  EditorCommandRequest,
  EditorCommandResultMap,
  EditorHistoryAction,
  EditorHistoryRequest,
  EditorOpenedResponse,
  EditorOpenRequest,
  EditorPatch,
  EditorQuery,
  EditorQueryKind,
  EditorQueryRequest,
  EditorQueryResultMap,
  EditorRequest,
  EditorResponse,
  EditorResultResponse,
  EditorSubscribedResponse,
  EditorSubscribeRequest,
  EditorUnsubscribedResponse,
  EditorUnsubscribeRequest,
  EditorUpdateNotification,
  EditorUpdateSubRequest,
  UndoStateSummary,
} from "./editor-contract.ts";

export const protocolVersion = 5;
export const DAEMON_BUILD = `${daemonPackage.version}-p${protocolVersion}`;

export type ClientRole = "automation" | "interactive";

export type DaemonCapability = "search" | "app" | "editor" | "events" | "stream" | "dryRun";
export const DAEMON_CAPABILITIES: readonly DaemonCapability[] = [
  "search",
  "app",
  "editor",
  "events",
  "stream",
  "dryRun",
];

export type MountedWorkspace = Readonly<{ id: DocId; directory: string }>;
export type Mount = { type: "mount"; directory: string; create?: { name: string } };
export type List = { type: "list" };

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

export type DaemonEvent =
  | Readonly<{
      kind: "workspaceChanged";
      workspace: DocId;
      version: WorkspaceVersion;
      undoState?: UndoStateSummary;
      sourceSessionId?: string;
      sourceSeq?: number;
    }>
  | Readonly<{ kind: "workspaceMounted"; workspace: MountedWorkspace }>;

export type EventNotification = { type: "event"; event: DaemonEvent };

export type Request =
  Mount | List | Query | Handshake | Shutdown | AppRequest | EditorRequest | SubscribeRequest | UnsubscribeRequest;

export type Response =
  | SearchResponse
  | AppResultResponse
  | AppChunkResponse
  | EditorResponse
  | EventNotification
  | { type: "daemonInfo"; info: DaemonInfo }
  | { type: "shuttingDown" }
  | { type: "subscribed" }
  | { type: "unsubscribed" }
  | { type: "mounted"; workspace: MountedWorkspace }
  | { type: "workspaces"; workspaces: MountedWorkspace[] }
  | { type: "error"; message: string };

export type { EditorUpdateNotification as DaemonEditorUpdate };
