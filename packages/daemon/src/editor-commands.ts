// Purpose: Dispatches all typed Kernel Editor/Workspace API commands on the daemon's hot replica.

import type { CommandOrigin, Workspace } from "@lode/core";
import { runOutlineEditorCommand, type EditorExec } from "./editor-commands-outline.ts";
import { runSchemaEditorCommand } from "./editor-commands-schema.ts";
import { runViewsEditorCommand } from "./editor-commands-views.ts";
import { runVimEditorCommand } from "./editor-commands-vim.ts";
import type { EditorCommand, EditorCommandResultMap } from "./editor-contract.ts";

export function executeEditorCommand<C extends EditorCommand>(
  workspace: Workspace,
  command: C,
  origin: CommandOrigin = "user",
): EditorCommandResultMap[C["kind"]] {
  const result = runCommand(workspace, command, origin);
  return result as EditorCommandResultMap[C["kind"]];
}

function runCommand(
  workspace: Workspace,
  command: EditorCommand,
  origin: CommandOrigin,
): EditorCommandResultMap[EditorCommand["kind"]] {
  const exec: EditorExec = (cmd, ...args) => workspace.executeWithOrigin(origin, cmd, ...args);
  switch (command.kind) {
    case "editLineText":
    case "editText":
    case "deleteText":
    case "anchorEdit":
    case "setDateValue":
    case "unlink":
    case "completeInlineMention":
    case "create":
    case "createWithText":
    case "outlineEnter":
    case "deleteOccurrence":
    case "deleteOccurrences":
    case "deleteFromOwner":
    case "mergeBackward":
    case "mergeForward":
    case "indentOccurrences":
    case "outdentOccurrences":
    case "moveOccurrencesUp":
    case "moveOccurrencesDown":
    case "move":
    case "promote":
    case "publish":
    case "insertReference":
    case "pasteOutlineRows":
    case "materializeDraft":
      return runOutlineEditorCommand(workspace, command, exec);
    case "vimChangeRows":
    case "vimPasteItems":
    case "vimOpenRows":
    case "vimShiftRows":
    case "vimJoinRows":
      return runVimEditorCommand(workspace, command, exec);
    case "addTag":
    case "removeTag":
    case "createAndApplyTag":
    case "createSupertag":
    case "convertToSupertag":
    case "tagFromText":
    case "setShowCheckbox":
    case "toggleShowCheckbox":
    case "setDone":
    case "toggleDone":
    case "cycleDoneState":
    case "setDoneStateMapping":
    case "clearDoneStateMapping":
    case "configureField":
    case "addFieldOption":
    case "addFieldOptionSource":
    case "makeFieldDiscoverable":
    case "setTupleVertical":
    case "toggleCheckboxField":
    case "createTuple":
    case "becomeTuple":
    case "replaceFieldValue":
    case "addFieldValue":
    case "pickFieldOption":
    case "addOptionalField":
    case "createOptionalField":
    case "removeOptionalField":
    case "moveFieldToOptional":
    case "promoteOptionalFieldToTemplate":
    case "insertOptionalField":
      return runSchemaEditorCommand(workspace, command, exec);
    case "setNodeView":
    case "setViewType":
    case "setViewSort":
    case "setViewFilters":
    case "setViewColumns":
    case "addBlankTableColumn":
    case "savePersonalViewAsDefault":
    case "discardPersonalView":
    case "addSupertagSearchTab":
    case "addSupertagNoteTab":
    case "addSupertagReferenceTab":
    case "removeSupertagTab":
    case "reorderSupertagTab":
    case "convertToSearch":
    case "convertToPlainNode":
    case "ensureSearchExpression":
    case "setSearchExpression":
    case "appendSearchClause":
    case "setAlias":
    case "removeAlias":
    case "pin":
    case "unpin":
    case "addWorkspaceArea":
    case "removeWorkspaceArea":
    case "reorderNavigation":
    case "findOrCreateJournalPart":
    case "findOrCreateAdjacentJournalPart":
    case "addJournalDefaultTag":
    case "removeJournalDefaultTag":
      return runViewsEditorCommand(workspace, command, exec);
  }
}
