// Purpose: Exposes the workspace and editor commands through the core package entry point.

export type { InlineRange, OccurrenceAddress } from "./commands/address.ts";
export { removeAlias, setAlias } from "./commands/alias.ts";
export { deleteFromOwner, deleteOccurrence } from "./commands/delete.ts";
export { deleteText, unlink } from "./commands/inline.ts";
export { mergeBackward, mergeForward } from "./commands/merge.ts";
export { create, indent, move, outdent } from "./commands/outline.ts";
export { promote, publish } from "./commands/ownership.ts";
export { convertToSupertag } from "./commands/roles.ts";
export type { Command } from "./commands/run.ts";
export { enter } from "./commands/split.ts";
export { addTag, createAndApplyTag, removeTag, tagFromText } from "./commands/tags.ts";
export { editLineText, editText } from "./commands/text.ts";
export { enterReference } from "./commands/values.ts";
export type { ChangeListener } from "./events/notifications.ts";
export type { SystemNodes } from "./graph/system-nodes.ts";
export { addressKey, isProjected, sameAddress, type NodeAddress, type Projected } from "./projection/address.ts";
export type { OutlineNameRun } from "./projection/line-text.ts";
export type { ChangeChannel, NodeChanges } from "./store/dependencies.ts";
export { newDocId, type DocId } from "./store/doc-id.ts";
export type { NodeId } from "./store/node-id.ts";
export type { Outline, OutlineRow } from "./workspace/outline.ts";
export { Workspace, type WorkspaceUpdate, type WorkspaceVersion } from "./workspace/workspace.ts";
