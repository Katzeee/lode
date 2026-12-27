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
  create,
  createSupertag,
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
} from "@lode/core";
import { defineCommandHandlers } from "./editor-commands-outline.ts";

export const viewsCommandHandlers = defineCommandHandlers({
  setNodeView(_workspace, command, exec) {
    return exec(setNodeView, command.address, command.config, command.accountId);
  },
  setViewType(_workspace, command, exec) {
    return exec(setViewType, command.address, command.viewType, command.accountId);
  },
  setViewSort(_workspace, command, exec) {
    return exec(setViewSort, command.address, command.sort, command.accountId);
  },
  setViewFilters(_workspace, command, exec) {
    return exec(setViewFilters, command.address, command.filters, command.accountId);
  },
  setViewColumns(_workspace, command, exec) {
    return exec(setViewColumns, command.address, command.columns, command.accountId);
  },
  addBlankTableColumn(_workspace, command, exec) {
    return exec(addBlankTableColumn, command.tableNode, command.accountId, command.supertag);
  },
  savePersonalViewAsDefault(_workspace, command, exec) {
    return exec(savePersonalViewAsDefault, command.address, command.accountId);
  },
  discardPersonalView(_workspace, command, exec) {
    return exec(discardPersonalView, command.address, command.accountId);
  },
  addSupertagSearchTab(workspace, command, exec) {
    const node = exec(addSupertagSearchTab, command.supertag, command.options);
    return node === undefined ? undefined : { node, key: workspace.readStableId(node) };
  },
  addSupertagNoteTab(workspace, command, exec) {
    const node = exec(addSupertagNoteTab, command.supertag, command.name);
    return node === undefined ? undefined : { node, key: workspace.readStableId(node) };
  },
  addSupertagReferenceTab(_workspace, command, exec) {
    return exec(addSupertagReferenceTab, command.supertag, command.target);
  },
  removeSupertagTab(_workspace, command, exec) {
    return exec(removeSupertagTab, command.supertag, command.tab);
  },
  reorderSupertagTab(_workspace, command, exec) {
    return exec(reorderSupertagTab, command.supertag, command.tab, command.position);
  },
  convertToSearch(_workspace, command, exec) {
    return exec(convertToSearch, command.line, command.clauses, command.untitledName);
  },
  convertToPlainNode(_workspace, command, exec) {
    return exec(convertToPlainNode, command.node);
  },
  ensureSearchExpression(workspace, command, exec) {
    const container = exec(ensureSearchExpression, command.node);
    return container === undefined ? undefined : { container, key: workspace.readStableId(container) };
  },
  createSearchExpressionChild(workspace, command, exec) {
    const created = exec((scope) => {
      const container = ensureSearchExpression(scope, command.node);
      if (container === undefined) {
        return undefined;
      }
      const node = create(scope, container);
      return node === undefined ? undefined : { container, node };
    });
    if (created === undefined) {
      return undefined;
    }
    return {
      container: created.container,
      containerKey: workspace.readStableId(created.container),
      node: created.node,
      key: workspace.readStableId(created.node),
    };
  },
  setSearchExpression(_workspace, command, exec) {
    return exec(setSearchExpression, command.node, command.clauses);
  },
  appendSearchClause(workspace, command, exec) {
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
  },
  setAlias(_workspace, command, exec) {
    return exec(setAlias, command.host, command.subject, command.alias);
  },
  removeAlias(_workspace, command, exec) {
    return exec(removeAlias, command.host, command.subject);
  },
  pin(_workspace, command, exec) {
    exec(pin, command.reference);
    return true;
  },
  unpin(_workspace, command, exec) {
    exec(unpin, command.reference);
    return true;
  },
  addWorkspaceArea(_workspace, command, exec) {
    exec(addWorkspaceArea, command.workspace);
    return true;
  },
  removeWorkspaceArea(_workspace, command, exec) {
    exec(removeWorkspaceArea, command.workspace);
    return true;
  },
  reorderNavigation(_workspace, command, exec) {
    exec(reorderNavigation, command.list, command.reference, command.position);
    return true;
  },
  findOrCreateJournalPart(_workspace, command, exec) {
    return exec(findOrCreateJournalPart, command.date, command.granularity);
  },
  findOrCreateAdjacentJournalPart(_workspace, command, exec) {
    return exec(findOrCreateAdjacentJournalPart, command.address, command.offset);
  },
  addJournalDefaultTag(_workspace, command, exec) {
    return exec(addJournalDefaultTag, command.granularity, command.tag);
  },
  removeJournalDefaultTag(_workspace, command, exec) {
    return exec(removeJournalDefaultTag, command.granularity, command.tag);
  },
  setupJournalDefaultTags(workspace, command, exec) {
    const byName = new Map(
      workspace.readPublishedSupertags().map((entry) => [entry.name.trim().toLowerCase(), entry.node]),
    );
    const missing = command.defaults.filter(
      ({ granularity }) => workspace.readJournalDefaultTags(granularity).length === 0,
    );
    if (missing.length === 0) {
      return false;
    }
    return exec((scope) => {
      let changed = false;
      for (const { granularity, tagName } of missing) {
        const key = tagName.trim().toLowerCase();
        let tag = byName.get(key);
        if (tag === undefined) {
          tag = createSupertag(scope, tagName);
          if (tag === undefined) {
            continue;
          }
          byName.set(key, tag);
        }
        changed = addJournalDefaultTag(scope, granularity, tag) || changed;
      }
      return changed;
    });
  },
});
