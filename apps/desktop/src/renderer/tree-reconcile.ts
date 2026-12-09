// Purpose: Preserves referential identity of unchanged TreeRow subtrees across re-reads via pure structural comparison.

import { sameAddress, type NodeViewItems, type OutlineRow, type Workspace } from "@lode/core";
import { sameRuns } from "./line-editor-events.ts";
import type { TreeRow } from "./workspace-helpers.ts";

export type ReconcileCache = {
  replica: Workspace;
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
    a.offersChildInput === b.offersChildInput &&
    a.canDelete === b.canDelete &&
    a.canPromote === b.canPromote &&
    a.canSetAlias === b.canSetAlias &&
    a.hasAlias === b.hasAlias &&
    a.canRemoveTags === b.canRemoveTags &&
    (a.definition === undefined) === (b.definition === undefined) &&
    (a.definition === undefined || b.definition === undefined || sameAddress(a.definition, b.definition)) &&
    sameRuns(a.name, b.name) &&
    sameTags(a.tags, b.tags)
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
    a.view.source !== b.view.source ||
    a.view.hasPersonalOverride !== b.view.hasPersonalOverride ||
    a.view.hasSharedDefault !== b.view.hasSharedDefault ||
    a.view.config.viewType !== b.view.config.viewType ||
    a.items.length !== b.items.length
  ) {
    return false;
  }
  const colsA = a.view.config.columns ?? [];
  const colsB = b.view.config.columns ?? [];
  if (colsA.length !== colsB.length || colsA.some((col, i) => col !== colsB[i])) {
    return false;
  }
  if (
    a.view.config.filters.length !== b.view.config.filters.length ||
    a.view.config.sort.length !== b.view.config.sort.length ||
    (a.view.config.filters.length > 0 &&
      JSON.stringify(a.view.config.filters) !== JSON.stringify(b.view.config.filters)) ||
    (a.view.config.sort.length > 0 && JSON.stringify(a.view.config.sort) !== JSON.stringify(b.view.config.sort))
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

/**
 * Reuses previous `TreeRow` object references whenever a tree rebuild left the row's visible
 * presentation, view items, and reconciled children identical.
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
        prev.depth === candidate.depth &&
        prev.siblingIndex === candidate.siblingIndex &&
        prev.siblingCount === candidate.siblingCount &&
        prev.hasVisibleChildren === candidate.hasVisibleChildren &&
        prev.canExpand === candidate.canExpand &&
        prev.expanded === candidate.expanded &&
        prev.previousSiblingPathKey === candidate.previousSiblingPathKey &&
        prev.previousSiblingExpanded === candidate.previousSiblingExpanded &&
        prev.nodeView?.config.viewType === candidate.nodeView?.config.viewType &&
        sameViewItems(prev.viewItems, candidate.viewItems) &&
        sameLinePresentation(prev.line, candidate.line) &&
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

/** Reconciles `built` against the previous snapshot for the same workspace replica. */
export function applyTreeReconcile(
  cacheRef: { current: ReconcileCache | undefined },
  replica: Workspace,
  built: { roots: TreeRow[]; visible: TreeRow[]; offersChildInput: boolean },
): { roots: TreeRow[]; visible: TreeRow[]; offersChildInput: boolean } {
  const prev = cacheRef.current;
  if (prev !== undefined && prev.replica === replica) {
    const reconciled = reconcileTreeRows(prev.byPathKey, built.roots);
    cacheRef.current = { replica, byPathKey: reconciled.byPathKey };
    return { roots: reconciled.roots, visible: reconciled.visible, offersChildInput: built.offersChildInput };
  }
  cacheRef.current = {
    replica,
    byPathKey: new Map(built.visible.map((row) => [row.pathKey, row])),
  };
  return built;
}
