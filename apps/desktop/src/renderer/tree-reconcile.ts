// Purpose: Preserves referential identity of unchanged TreeRow subtrees across body-only edits and collects per-tree watched NodeIds for scoped subscriptions.

import { isProjected, sameAddress, type NodeAddress, type NodeId, type OutlineRow, type Workspace } from "@lode/core";
import { collectAddressIds, type GraphVersion } from "./graph-version-context.ts";
import { sameRuns } from "./line-editor-events.ts";
import type { TreeRow } from "./workspace-helpers.ts";

export type ReconcileCache = {
  replica: Workspace;
  revision: number;
  structural: number;
  byPathKey: Map<string, TreeRow>;
};

function addressTouched(address: NodeAddress, changedIds: ReadonlySet<NodeId>): boolean {
  return isProjected(address)
    ? addressTouched(address.source, changedIds) || addressTouched(address.instance, changedIds)
    : changedIds.has(address);
}

function tupleValuesTouched(replica: Workspace, tupleAddress: NodeAddress, changedIds: ReadonlySet<NodeId>): boolean {
  for (const valueRow of replica.readOutline(tupleAddress).rows) {
    if (addressTouched(valueRow.node, changedIds)) {
      return true;
    }
    for (const run of valueRow.name) {
      if (run.ref !== undefined && addressTouched(run.ref, changedIds)) {
        return true;
      }
    }
  }
  return false;
}

function isStaticViewItems(row: TreeRow): boolean {
  const items = row.viewItems;
  return (
    items === undefined ||
    (items.isSearch !== true && items.view.config.filters.length === 0 && items.view.config.sort.length === 0)
  );
}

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
 * Reuses previous `TreeRow` object references whenever a non-structural edit left the row's visible
 * presentation, tuple value dependencies, and reconciled children identical.
 */
export function reconcileTreeRows(
  replica: Workspace,
  prevByPathKey: ReadonlyMap<string, TreeRow>,
  roots: TreeRow[],
  changedIds: ReadonlySet<NodeId>,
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
        !addressTouched(candidate.line.node, changedIds) &&
        (candidate.line.definition === undefined || !addressTouched(candidate.line.definition, changedIds)) &&
        (candidate.line.kind !== "tuple" ||
          candidate.children.length > 0 ||
          !tupleValuesTouched(replica, candidate.line.node, changedIds)) &&
        prev.depth === candidate.depth &&
        prev.siblingIndex === candidate.siblingIndex &&
        prev.siblingCount === candidate.siblingCount &&
        prev.hasVisibleChildren === candidate.hasVisibleChildren &&
        prev.canExpand === candidate.canExpand &&
        prev.expanded === candidate.expanded &&
        prev.previousSiblingPathKey === candidate.previousSiblingPathKey &&
        prev.previousSiblingExpanded === candidate.previousSiblingExpanded &&
        prev.nodeView?.config.viewType === candidate.nodeView?.config.viewType &&
        (prev.viewItems === undefined) === (candidate.viewItems === undefined) &&
        isStaticViewItems(candidate) &&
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

/** Collects every NodeId whose body edit can affect an outline tree's displayed labels, mentions, tags, or tuple values/validation. */
export function collectTreeWatchedIds(replica: Workspace, root: NodeAddress, visible: readonly TreeRow[]): Set<NodeId> {
  const watched = new Set<NodeId>();
  collectAddressIds(root, watched);
  for (const row of visible) {
    collectAddressIds(row.line.node, watched);
    if (row.line.definition !== undefined) {
      collectAddressIds(row.line.definition, watched);
    }
    for (const tag of row.line.tags) {
      collectAddressIds(tag.node, watched);
    }
    for (const run of row.line.name) {
      if (run.ref !== undefined) {
        collectAddressIds(run.ref, watched);
      }
    }
    if (row.line.kind === "tuple" && row.children.length === 0) {
      for (const valueRow of replica.readOutline(row.line.node).rows) {
        collectAddressIds(valueRow.node, watched);
        for (const run of valueRow.name) {
          if (run.ref !== undefined) {
            collectAddressIds(run.ref, watched);
          }
        }
      }
    }
  }
  return watched;
}

/** Reconciles `built` against the previous snapshot when only a single non-structural revision elapsed. */
export function applyTreeReconcile(
  cacheRef: { current: ReconcileCache | undefined },
  replica: Workspace,
  graphVersion: GraphVersion,
  built: { roots: TreeRow[]; visible: TreeRow[]; offersChildInput: boolean },
): { roots: TreeRow[]; visible: TreeRow[]; offersChildInput: boolean } {
  const prev = cacheRef.current;
  if (
    prev !== undefined &&
    prev.replica === replica &&
    prev.structural === graphVersion.structural &&
    prev.revision + 1 === graphVersion.revision
  ) {
    const reconciled = reconcileTreeRows(replica, prev.byPathKey, built.roots, graphVersion.changedIds);
    cacheRef.current = {
      replica,
      revision: graphVersion.revision,
      structural: graphVersion.structural,
      byPathKey: reconciled.byPathKey,
    };
    return { roots: reconciled.roots, visible: reconciled.visible, offersChildInput: built.offersChildInput };
  }
  cacheRef.current = {
    replica,
    revision: graphVersion.revision,
    structural: graphVersion.structural,
    byPathKey: new Map(built.visible.map((row) => [row.pathKey, row])),
  };
  return built;
}
