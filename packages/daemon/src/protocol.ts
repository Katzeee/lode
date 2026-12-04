// Purpose: Defines the versioned workspace sync messages shared across the local channel.

import type { WorkspaceUpdate, WorkspaceVersion } from "@lode/core";
import type { Lease } from "@lode/store";

export const protocolVersion = 1;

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
export type Request = Hello | Sync | Release;

export type Opened = { type: "opened"; lease: Lease; updates: WorkspaceUpdate[]; version: WorkspaceVersion };
export type Ack = { type: "ack"; version: WorkspaceVersion; pull?: WorkspaceUpdate };
export type Response = Opened | Ack | { type: "refresh" } | { type: "released" } | { type: "error"; message: string };
