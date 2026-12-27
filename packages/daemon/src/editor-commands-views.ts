// Purpose: Executes view, homepage tab, live search, alias, navigation, and journal commands for the Kernel Editor API.

import {
  addBlankTableColumn,
  addJournalDefaultTag,
  addSupertagNoteTab,
  addSupertagReferenceTab,
  addSupertagSearchTab,
  addWorkspaceArea,
  appendSearchClause,
  convertToPlainNode,
  convertToSearch,
  discardPersonalView,
  ensureSearchExpression,
  findOrCreateAdjacentJournalPart,
  findOrCreateJournalPart,
  pin,
  removeAlias,
  removeJournalDefaultTag,
  removeSupertagTab,
  removeWorkspaceArea,
  reorderNavigation,
  reorderSupertagTab,
  savePersonalViewAsDefault,
  setAlias,
  setNodeView,
  setSearchExpression,
  setViewColumns,
  setViewFilters,
  setViewSort,
  setViewType,
  unpin,
  type Workspace,
} from "@lode/core";
import type { EditorExec } from "./editor-commands-outline.ts";
import type { EditorCommand, EditorCommandResultMap } from "./editor-contract.ts";

export type ViewsEditorCommand = Extract<
  EditorCommand,
  {
    kind:
      | "setNodeView"
      | "setViewType"
      | "setViewSort"
      | "setViewFilters"
      | "setViewColumns"
      | "addBlankTableColumn"
      | "savePersonalViewAsDefault"
      | "discardPersonalView"
      | "addSupertagSearchTab"
      | "addSupertagNoteTab"
      | "addSupertagReferenceTab"
      | "removeSupertagTab"
      | "reorderSupertagTab"
      | "convertToSearch"
      | "convertToPlainNode"
      | "ensureSearchExpression"
      | "setSearchExpression"
      | "appendSearchClause"
      | "setAlias"
      | "removeAlias"
      | "pin"
      | "unpin"
      | "addWorkspaceArea"
      | "removeWorkspaceArea"
      | "reorderNavigation"
      | "findOrCreateJournalPart"
      | "findOrCreateAdjacentJournalPart"
      | "addJournalDefaultTag"
      | "removeJournalDefaultTag";
  }
>;

export function runViewsEditorCommand(
  workspace: Workspace,
  command: ViewsEditorCommand,
  exec: EditorExec,
): EditorCommandResultMap[ViewsEditorCommand["kind"]] {
  switch (command.kind) {
    case "setNodeView":
      return exec(setNodeView, command.address, command.config, command.accountId);
    case "setViewType":
      return exec(setViewType, command.address, command.viewType, command.accountId);
    case "setViewSort":
      return exec(setViewSort, command.address, command.sort, command.accountId);
    case "setViewFilters":
      return exec(setViewFilters, command.address, command.filters, command.accountId);
    case "setViewColumns":
      return exec(setViewColumns, command.address, command.columns, command.accountId);
    case "addBlankTableColumn":
      return exec(addBlankTableColumn, command.tableNode, command.accountId, command.supertag);
    case "savePersonalViewAsDefault":
      return exec(savePersonalViewAsDefault, command.address, command.accountId);
    case "discardPersonalView":
      return exec(discardPersonalView, command.address, command.accountId);
    case "addSupertagSearchTab": {
      const node = exec(addSupertagSearchTab, command.supertag, command.options);
      return node === undefined ? undefined : { node, key: workspace.readStableId(node) };
    }
    case "addSupertagNoteTab": {
      const node = exec(addSupertagNoteTab, command.supertag, command.name);
      return node === undefined ? undefined : { node, key: workspace.readStableId(node) };
    }
    case "addSupertagReferenceTab":
      return exec(addSupertagReferenceTab, command.supertag, command.target);
    case "removeSupertagTab":
      return exec(removeSupertagTab, command.supertag, command.tab);
    case "reorderSupertagTab":
      return exec(reorderSupertagTab, command.supertag, command.tab, command.position);
    case "convertToSearch":
      return exec(convertToSearch, command.line, command.clauses, command.untitledName);
    case "convertToPlainNode":
      return exec(convertToPlainNode, command.node);
    case "ensureSearchExpression": {
      const container = exec(ensureSearchExpression, command.node);
      return container === undefined ? undefined : { container, key: workspace.readStableId(container) };
    }
    case "setSearchExpression":
      return exec(setSearchExpression, command.node, command.clauses);
    case "appendSearchClause": {
      const created = exec(appendSearchClause, command.node, command.clause);
      if (created === undefined) {
        return undefined;
      }
      const container = workspace.readSearchExpressionContainer(command.node);
      return {
        node: created,
        key: workspace.readStableId(created),
        ...(container !== undefined ? { containerKey: workspace.readStableId(container) } : {}),
      };
    }
    case "setAlias":
      return exec(setAlias, command.host, command.subject, command.alias);
    case "removeAlias":
      return exec(removeAlias, command.host, command.subject);
    case "pin":
      exec(pin, command.reference);
      return true;
    case "unpin":
      exec(unpin, command.reference);
      return true;
    case "addWorkspaceArea":
      exec(addWorkspaceArea, command.workspace);
      return true;
    case "removeWorkspaceArea":
      exec(removeWorkspaceArea, command.workspace);
      return true;
    case "reorderNavigation":
      exec(reorderNavigation, command.list, command.reference, command.position);
      return true;
    case "findOrCreateJournalPart":
      return exec(findOrCreateJournalPart, command.date, command.granularity);
    case "findOrCreateAdjacentJournalPart":
      return exec(findOrCreateAdjacentJournalPart, command.address, command.offset);
    case "addJournalDefaultTag":
      return exec(addJournalDefaultTag, command.granularity, command.tag);
    case "removeJournalDefaultTag":
      return exec(removeJournalDefaultTag, command.granularity, command.tag);
  }
}
