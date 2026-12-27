// Purpose: Exposes the thin @lode/client SDK, App operation registry, contract types, and daemon lifecycle helpers.

export * from "@lode/app/contract";
export { defaultProfileDirectory, readLastWorkspace, resolveProfile, writeLastWorkspace } from "@lode/daemon/profile";
export {
  DAEMON_BUILD,
  DEFAULT_CLI_IDLE_MS,
  DEFAULT_DAEMON_START_TIMEOUT_MS,
  DaemonVersionMismatchError,
  type DaemonSpawnSpec,
  type EnsureDaemonOptions,
} from "@lode/daemon/runtime";
export {
  DAEMON_CAPABILITIES,
  protocolVersion,
  type AppChunkResponse,
  type ClientRole,
  type DaemonCapability,
  type DaemonEvent,
  type DaemonInfo,
  type MountedWorkspace,
  type UndoStateSummary,
} from "@lode/protocol";
export {
  LodeClient,
  type AppCallOptions,
  type AppCallResult,
  type DryRunCallResult,
  type LodeClientOptions,
  type SubscribeOptions,
} from "./client.ts";
