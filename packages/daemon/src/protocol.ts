// Purpose: Defines the versioned workspace sync messages shared across the local channel.

import type { DocId, WorkspaceUpdate, WorkspaceVersion } from "@lode/core";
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
export type Request = WorkspaceRequest | Mount | List | Attach;

export type Opened = { type: "opened"; lease: Lease; updates: WorkspaceUpdate[]; version: WorkspaceVersion };
export type Ack = { type: "ack"; version: WorkspaceVersion; pull?: WorkspaceUpdate };
export type Response =
  | Opened
  | Ack
  | { type: "mounted" | "attached"; workspace: MountedWorkspace }
  | { type: "workspaces"; workspaces: MountedWorkspace[] }
  | { type: "refresh" }
  | { type: "released" }
  | { type: "error"; message: string };
