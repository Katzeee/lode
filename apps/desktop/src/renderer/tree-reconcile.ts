// Purpose: Preserves referential identity of unchanged TreeRow subtrees across subscription patches via pure structural comparison.

import {
  sameAddress,
  type EffectiveNodeView,
  type NodeAddress,
  type NodeViewItems,
  type OutlineRow,
} from "@lode/core/client";
import type { EditorRowReadState } from "@lode/daemon/editor-contract";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { HiddenFieldItem } from "./hidden-fields-state.ts";
import { sameRuns } from "./line-editor-events.ts";
import type { TreeRow } from "./workspace-helpers.ts";

export type ReconcileCache = {
  workspace: EditorWorkspace;
  byPathKey: Map<string, TreeRow>;
};

function sameTags(a: OutlineRow["tags"], b: OutlineRow["tags"]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (!sameAddress(a[i]!.node, b[i]!.node) || !sameRuns(a[i]!.name, b[i]!.name)) {
      return false;
    }
  }
  return true;
}

function sameLinePresentation(a: OutlineRow, b: OutlineRow): boolean {
  return (
    sameAddress(a.node, b.node) &&
    sameAddress(a.parent, b.parent) &&
    a.link === b.link &&
    a.kind === b.kind &&
    a.canEditName === b.canEditName &&
    a.isSupertag === b.isSupertag &&
    a.isFieldDefinition === b.isFieldDefinition &&
    a.hasChildren === b.hasChildren &&
    a.canBecomeTuple === b.canBecomeTuple &&
    a.offersChildInput === b.offersChildInput &&
    a.canDelete === b.canDelete &&
    a.canPromote === b.canPromote &&
    a.canSetAlias === b.canSetAlias &&
    a.hasAlias === b.hasAlias &&
    a.canRemoveTags === b.canRemoveTags &&
    sameOptionalAddress(a.definition, b.definition) &&
    sameOptionalAddress(a.template, b.template) &&
    sameRuns(a.name, b.name) &&
    sameTags(a.tags, b.tags)
  );
}

function sameOptionalAddress(a: NodeAddress | undefined, b: NodeAddress | undefined): boolean {
  return a === undefined || b === undefined ? a === b : sameAddress(a, b);
}

function sameEffectiveNodeView(a: EffectiveNodeView | undefined, b: EffectiveNodeView | undefined): boolean {
  if (a === b) {
    return true;
  }
  if (a === undefined || b === undefined) {
    return false;
  }
  if (
    a.node !== b.node ||
    a.source !== b.source ||
    a.hasPersonalOverride !== b.hasPersonalOverride ||
    a.hasSharedDefault !== b.hasSharedDefault ||
    a.config.viewType !== b.config.viewType
  ) {
    return false;
  }
  const colsA = a.config.columns ?? [];
  const colsB = b.config.columns ?? [];
  return (
    colsA.length === colsB.length &&
    !colsA.some((col, i) => col !== colsB[i]) &&
    a.config.filters.length === b.config.filters.length &&
    a.config.sort.length === b.config.sort.length &&
    (a.config.filters.length === 0 || JSON.stringify(a.config.filters) === JSON.stringify(b.config.filters)) &&
    (a.config.sort.length === 0 || JSON.stringify(a.config.sort) === JSON.stringify(b.config.sort))
  );
}

function sameViewItems(a: NodeViewItems | undefined, b: NodeViewItems | undefined): boolean {
  if (a === b) {
    return true;
  }
  if (a === undefined || b === undefined) {
    return false;
  }
  if (
    a.isSearch !== b.isSearch ||
    a.primarySupertag !== b.primarySupertag ||
    a.items.length !== b.items.length ||
    !sameEffectiveNodeView(a.view, b.view)
  ) {
    return false;
  }
  for (let i = 0; i < a.items.length; i++) {
    const itemA = a.items[i]!;
    const itemB = b.items[i]!;
    if (
      itemA.node !== itemB.node ||
      !sameAddress(itemA.address, itemB.address) ||
      itemA.link !== itemB.link ||
      itemA.source !== itemB.source ||
      itemA.name !== itemB.name
    ) {
      return false;
    }
  }
  return true;
}

function sameSearchList(a: TreeRow["searchList"], b: TreeRow["searchList"]): boolean {
  return (
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.primarySupertag === b.primarySupertag &&
      a.parentPathKey === b.parentPathKey)
  );
}

function sameRowState(a: EditorRowReadState, b: EditorRowReadState): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function sameChildren(a: readonly TreeRow[], b: readonly TreeRow[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function sameHiddenFields(a: readonly HiddenFieldItem[], b: readonly HiddenFieldItem[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    const itemA = a[i]!;
    const itemB = b[i]!;
    if (
      itemA.fieldKey !== itemB.fieldKey ||
      itemA.pathKey !== itemB.pathKey ||
      itemA.hasValue !== itemB.hasValue ||
      !sameLinePresentation(itemA.line, itemB.line)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Reuses previous `TreeRow` object references whenever a tree rebuild left the row's visible
 * presentation, rowState, view items, and reconciled children identical.
 */
export function reconcileTreeRows(
  prevByPathKey: ReadonlyMap<string, TreeRow>,
  roots: TreeRow[],
): { roots: TreeRow[]; visible: TreeRow[]; byPathKey: Map<string, TreeRow> } {
  const visible: TreeRow[] = [];
  const byPathKey = new Map<string, TreeRow>();

  function visit(list: TreeRow[]): TreeRow[] {
    return list.map((next) => {
      const reconciledChildren = next.children.length > 0 ? visit(next.children) : next.children;
      const candidate = reconciledChildren === next.children ? next : { ...next, children: reconciledChildren };
      const prev = prevByPathKey.get(candidate.pathKey);
      if (
        prev !== undefined &&
        prev.key === candidate.key &&
        prev.depth === candidate.depth &&
        prev.siblingIndex === candidate.siblingIndex &&
        prev.siblingCount === candidate.siblingCount &&
        sameOptionalAddress(prev.grandparent, candidate.grandparent) &&
        sameOptionalAddress(prev.previousSibling?.node, candidate.previousSibling?.node) &&
        prev.previousSiblingPathKey === candidate.previousSiblingPathKey &&
        prev.previousSiblingExpanded === candidate.previousSiblingExpanded &&
        sameOptionalAddress(prev.nextSibling?.node, candidate.nextSibling?.node) &&
        prev.hasVisibleChildren === candidate.hasVisibleChildren &&
        prev.isHorizontalTuple === candidate.isHorizontalTuple &&
        prev.showsChildInput === candidate.showsChildInput &&
        prev.canExpand === candidate.canExpand &&
        prev.expanded === candidate.expanded &&
        sameEffectiveNodeView(prev.nodeView, candidate.nodeView) &&
        sameViewItems(prev.viewItems, candidate.viewItems) &&
        sameSearchList(prev.searchList, candidate.searchList) &&
        sameRowState(prev.rowState, candidate.rowState) &&
        sameLinePresentation(prev.line, candidate.line) &&
        sameHiddenFields(prev.hiddenFields, candidate.hiddenFields) &&
        sameChildren(prev.children, candidate.children)
      ) {
        byPathKey.set(prev.pathKey, prev);
        return prev;
      }
      byPathKey.set(candidate.pathKey, candidate);
      return candidate;
    });
  }

  function flatten(list: readonly TreeRow[]): void {
    for (const row of list) {
      visible.push(row);
      if (row.children.length > 0) {
        flatten(row.children);
      }
    }
  }

  const nextRoots = visit(roots);
  flatten(nextRoots);
  return { roots: nextRoots, visible, byPathKey };
}

/** Reconciles `built` against the previous snapshot for the same EditorWorkspace client. */
export function applyTreeReconcile(
  cacheRef: { current: ReconcileCache | undefined },
  workspace: EditorWorkspace,
  built: {
    roots: TreeRow[];
    hiddenRoots: readonly HiddenFieldItem[];
    visible: TreeRow[];
    showsChildInput: boolean;
  },
): {
  roots: TreeRow[];
  hiddenRoots: readonly HiddenFieldItem[];
  visible: TreeRow[];
  showsChildInput: boolean;
} {
  const prev = cacheRef.current;
  if (prev !== undefined && prev.workspace === workspace) {
    const reconciled = reconcileTreeRows(prev.byPathKey, built.roots);
    cacheRef.current = { workspace, byPathKey: reconciled.byPathKey };
    return {
      roots: reconciled.roots,
      hiddenRoots: built.hiddenRoots,
      visible: reconciled.visible,
      showsChildInput: built.showsChildInput,
    };
  }
  cacheRef.current = {
    workspace,
    byPathKey: new Map(built.visible.map((row) => [row.pathKey, row])),
  };
  return built;
}
