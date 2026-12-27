// Purpose: Exports in-process Kernel Editor API query, command, and patch evaluators for daemon and DOM-free thin-client tests.

export { executeEditorCommand } from "./editor-commands.ts";
export { diffOutlineTreeData, evaluateOutlineTreeQuery } from "./editor-outline.ts";
export { buildPickerNodeData, executeEditorQuery } from "./editor-queries.ts";
export { computeEditorPatch } from "./editor-subscriptions.ts";
