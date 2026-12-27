// Purpose: Projects daemon EditorOutlineTreeData into pane TreeRow trees in one reconciled pass (preserving unchanged row references) and provides pure address/text helpers.

import {
  sameAddress,
  type EffectiveNodeView,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type OutlineNameRun,
  type OutlineRow,
} from "@lode/core/client";
import type { EditorOutlineTreeData, EditorOutlineTreeRow, EditorRowReadState } from "@lode/daemon/editor-contract";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { HiddenFieldItem, HiddenFieldsController } from "./hidden-fields-state.ts";
import { sameRuns } from "./line-editor-events.ts";

export type PinnedOutlineRow = Readonly<{
  parentPathKey: string;
  owner: NodeAddress;
  node: NodeAddress;
  nodeKey: string;
  anchorRowKey?: string;
  anchorSide?: "before" | "after";
}>;

/** Full occurrence path of materialization-invariant node keys from the enclosing pane root down to a specific row. */
export type NodePath = readonly string[];

export const pathKeyOf = (path: NodePath): string => path.join("/");

export const extendPath = (path: NodePath, segment: string): NodePath => [...path, segment];

export function sameOptionalAddress(a: NodeAddress | undefined, b: NodeAddress | undefined): boolean {
  return a === undefined || b === undefined ? a === b : sameAddress(a, b);
}

export type TreeRow = {
  line: OutlineRow;
  /** Occurrence path from the pane root to this row (distinguishes duplicate references). */
  path: NodePath;
  /** Materialization-invariant node key (`readStableId` from daemon). */
  key: string;
  /** Stable occurrence key (`pathKeyOf(path)`) for UI expansion, focus, selection, and inline toolbars. */
  pathKey: string;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  grandparent: NodeAddress | undefined;
  previousSibling: OutlineRow | undefined;
  previousSiblingPathKey: string | undefined;
  previousSiblingExpanded: boolean | undefined;
  nextSibling: OutlineRow | undefined;
  hasVisibleChildren: boolean;
  isHorizontalTuple: boolean;
  showsChildInput: boolean;
  canExpand: boolean;
  expanded: boolean;
  nodeView?: EffectiveNodeView;
  viewItems?: NodeViewItems;
  /** Present when this row is a direct live-search result (top-level search, Supertag table, or inline expanded search). */
  searchList?: Readonly<{ primarySupertag?: NodeId; parentPathKey: string }>;
  /** Bundled per-row metadata delivered directly by the daemon's `outlineTree` subscription. */
  rowState: EditorRowReadState;
  hiddenFields: readonly HiddenFieldItem[];
  children: TreeRow[];
};

export type TreeBuildCache = {
  workspace?: EditorWorkspace;
  byPathKey: Map<string, { row: TreeRow; source: EditorOutlineTreeRow }>;
};

export type MaterializeOutlineOptions = Readonly<{
  rootPath: NodePath;
  hiddenFields?: HiddenFieldsController;
  suppressHiddenFields?: boolean;
  rootTupleMode?: "all" | "only" | "exclude";
  workspace?: EditorWorkspace;
  cacheRef?: { current: TreeBuildCache | undefined };
}>;

function deepValueEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => deepValueEqual(v, b[i]));
  }
  if (Array.isArray(b)) {
    return false;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
  const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
  return keysA.length === keysB.length && keysA.every((k) => deepValueEqual(objA[k], objB[k]));
}

function sameTags(a: OutlineRow["tags"], b: OutlineRow["tags"]): boolean {
  return (
    a === b ||
    (a.length === b.length && a.every((t, i) => sameAddress(t.node, b[i]!.node) && sameRuns(t.name, b[i]!.name)))
  );
}

function sameLinePresentation(a: OutlineRow, b: OutlineRow): boolean {
  return (
    a === b ||
    (sameAddress(a.node, b.node) &&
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
      sameTags(a.tags, b.tags))
  );
}

function sameChildren(a: readonly TreeRow[], b: readonly TreeRow[]): boolean {
  if (a === b) {
    return true;
  }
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
  if (a === b) {
    return true;
  }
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

function sameRowPayload(prev: TreeRow, candidate: TreeRow): boolean {
  return (
    prev.key === candidate.key &&
    prev.depth === candidate.depth &&
    sameOptionalAddress(prev.grandparent, candidate.grandparent) &&
    prev.hasVisibleChildren === candidate.hasVisibleChildren &&
    prev.isHorizontalTuple === candidate.isHorizontalTuple &&
    prev.showsChildInput === candidate.showsChildInput &&
    prev.canExpand === candidate.canExpand &&
    prev.expanded === candidate.expanded &&
    deepValueEqual(prev.nodeView, candidate.nodeView) &&
    deepValueEqual(prev.viewItems, candidate.viewItems) &&
    deepValueEqual(prev.searchList, candidate.searchList) &&
    deepValueEqual(prev.rowState, candidate.rowState) &&
    sameLinePresentation(prev.line, candidate.line)
  );
}

/**
 * Projects daemon-delivered `EditorOutlineTreeData` into pane `TreeRow`s in one single pass,
 * applying pane-local `HiddenFieldsController` partitioning and preserving unchanged `TreeRow`
 * references (in O(1) for `rowsPatch`-preserved source rows, and structurally for `full` patches).
 */
export function buildTreeFromOutlineData(
  data: EditorOutlineTreeData,
  options: MaterializeOutlineOptions,
): { roots: TreeRow[]; hiddenRoots: readonly HiddenFieldItem[]; visible: TreeRow[]; showsChildInput: boolean } {
  const { rootPath, hiddenFields, suppressHiddenFields = false, rootTupleMode = "all", workspace, cacheRef } = options;
  const prevCache =
    cacheRef?.current !== undefined && cacheRef.current.workspace === workspace
      ? cacheRef.current.byPathKey
      : undefined;
  const nextCache =
    cacheRef !== undefined ? new Map<string, { row: TreeRow; source: EditorOutlineTreeRow }>() : undefined;
  const visible: TreeRow[] = [];

  function visit(
    parentPath: NodePath,
    rawRows: readonly EditorOutlineTreeRow[],
    depth: number,
  ): { rows: TreeRow[]; hiddenItems: readonly HiddenFieldItem[] } {
    const parentPathKey = pathKeyOf(parentPath);
    const skipHidden =
      suppressHiddenFields || hiddenFields === undefined || (depth === 0 && rootTupleMode === "exclude");
    const hideMeta = data.hideMetaByParentPath[parentPathKey];
    const partitioned =
      skipHidden || hideMeta === undefined
        ? { visibleRows: rawRows, hiddenItems: [] as readonly HiddenFieldItem[] }
        : hiddenFields.partitionRows(parentPath, rawRows, hideMeta);

    const rows: TreeRow[] = [];
    for (let index = 0; index < partitioned.visibleRows.length; index++) {
      const src = partitioned.visibleRows[index]!;
      const prevRow = index > 0 ? rows[index - 1] : undefined;
      const nextSrc = index + 1 < partitioned.visibleRows.length ? partitioned.visibleRows[index + 1] : undefined;
      const childResult =
        src.children.length > 0
          ? visit(src.path, src.children, depth + 1)
          : { rows: [] as TreeRow[], hiddenItems: [] as readonly HiddenFieldItem[] };

      const cached = prevCache?.get(src.pathKey);
      const prev = cached?.row;
      const neighborsMatch =
        prev !== undefined &&
        prev.siblingIndex === index &&
        prev.siblingCount === partitioned.visibleRows.length &&
        sameOptionalAddress(prev.previousSibling?.node, prevRow?.line.node) &&
        prev.previousSiblingPathKey === prevRow?.pathKey &&
        prev.previousSiblingExpanded === prevRow?.expanded &&
        sameOptionalAddress(prev.nextSibling?.node, nextSrc?.line.node) &&
        sameChildren(prev.children, childResult.rows) &&
        sameHiddenFields(prev.hiddenFields, childResult.hiddenItems);

      let row: TreeRow;
      if (neighborsMatch && cached!.source === src) {
        row = prev;
      } else {
        const candidate: TreeRow = {
          line: src.line,
          path: src.path,
          key: src.key,
          pathKey: src.pathKey,
          depth: src.depth,
          siblingIndex: index,
          siblingCount: partitioned.visibleRows.length,
          grandparent: src.grandparent,
          previousSibling: prevRow?.line,
          previousSiblingPathKey: prevRow?.pathKey,
          previousSiblingExpanded: prevRow?.expanded,
          nextSibling: nextSrc?.line,
          hasVisibleChildren: src.hasVisibleChildren,
          isHorizontalTuple: src.isHorizontalTuple,
          showsChildInput: src.showsChildInput,
          canExpand: src.canExpand,
          expanded: src.expanded,
          nodeView: src.nodeView,
          viewItems: src.viewItems,
          searchList: src.searchList,
          rowState: src.rowState,
          hiddenFields: childResult.hiddenItems,
          children: childResult.rows,
        };
        row = neighborsMatch && sameRowPayload(prev, candidate) ? prev : candidate;
      }
      rows.push(row);
      nextCache?.set(row.pathKey, { row, source: src });
    }
    return { rows, hiddenItems: partitioned.hiddenItems };
  }

  function flatten(list: readonly TreeRow[]): void {
    for (const row of list) {
      visible.push(row);
      if (row.children.length > 0) {
        flatten(row.children);
      }
    }
  }

  const top = visit(rootPath, data.roots, 0);
  flatten(top.rows);
  if (cacheRef !== undefined && nextCache !== undefined) {
    cacheRef.current = { workspace, byPathKey: nextCache };
  }
  return {
    roots: top.rows,
    hiddenRoots: top.hiddenItems,
    visible,
    showsChildInput: data.showsChildInput,
  };
}

/** Display text of a node's runs, substituting inline mention captions and inline dates for their placeholder anchors. */
export function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.caption ?? run.date ?? run.text).join("");
}

/** Raw UTF-16 storage length of a node's runs (each inline mention/date anchor counts as 1 code unit). */
export function runsTextLength(runs: readonly OutlineNameRun[]): number {
  return runs.reduce((total, run) => total + run.text.length, 0);
}
