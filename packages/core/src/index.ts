// Purpose: Exposes the workspace and editor commands through the core package entry point.

export type { InlineRange, OccurrenceAddress } from "./commands/address.ts";
export type { ReferenceDestination } from "./commands/reference.ts";
export type { ChangeListener } from "./events/notifications.ts";
export type { SystemNodes } from "./graph/system-nodes.ts";
export { addressKey, isProjected, sameAddress, type NodeAddress, type Projected } from "./projection/address.ts";
export type { OutlineNameRun } from "./projection/line-text.ts";
export type { ChangeChannel, NodeChanges } from "./store/dependencies.ts";
export { newDocId, type DocId } from "./store/doc-id.ts";
export type { NodeId } from "./store/node-id.ts";
export type { Command, CommandScope } from "./workspace/command-scope.ts";
export * from "./workspace/editor-commands.ts";
export { shiftJournalDate, type JournalDate, type JournalGranularity } from "./journal/date.ts";
export type { NavigationList } from "./workspace/navigation.ts";
export { NodeSpace } from "./workspace/node-space.ts";
export type { PeerHistories, PeerHistory } from "./workspace/peer-history.ts";
export type { PeerLease, PeerLeaseAuthority, PeerRecord } from "./workspace/peers.ts";
export type { NodeReference } from "./store/reference.ts";
export type { SearchEntry, SearchIndexRecord } from "./workspace/search.ts";
export type { NodeHeader, Outline, OutlineRow } from "./workspace/outline.ts";
export {
  coversVersion,
  type WorkspaceSnapshot,
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "./workspace/replication.ts";
export { Workspace } from "./workspace/workspace.ts";
