// Purpose: Dispatches all typed Kernel Editor/Workspace API commands via one exhaustive handler registry.

import type { CommandOrigin, Workspace } from "@lode/core";
import { outlineCommandHandlers, type EditorCommandHandlers, type EditorExec } from "./editor-commands-outline.ts";
import { schemaCommandHandlers } from "./editor-commands-schema.ts";
import { viewsCommandHandlers } from "./editor-commands-views.ts";
import { vimCommandHandlers } from "./editor-commands-vim.ts";
import type { EditorCommand, EditorCommandResultMap } from "./editor-contract.ts";

const EDITOR_COMMAND_HANDLERS: EditorCommandHandlers = {
  ...outlineCommandHandlers,
  ...vimCommandHandlers,
  ...schemaCommandHandlers,
  ...viewsCommandHandlers,
};

export function executeEditorCommand<C extends EditorCommand>(
  workspace: Workspace,
  command: C,
  origin: CommandOrigin = "user",
): EditorCommandResultMap[C["kind"]] {
  const exec: EditorExec = (cmd, ...args) => workspace.executeWithOrigin(origin, cmd, ...args);
  const handler = EDITOR_COMMAND_HANDLERS[command.kind] as unknown as (
    workspace: Workspace,
    command: C,
    exec: EditorExec,
  ) => EditorCommandResultMap[C["kind"]];
  return handler(workspace, command, exec);
}
