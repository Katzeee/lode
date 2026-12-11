// Purpose: Builds materialization-invariant path-keyed outline trees (with filtered/sorted/search views, inline custom views, and table-column tuple filtering) and reads text runs.

import {
  addressKey,
  isProjected,
  sameAddress,
  type EffectiveNodeView,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type OutlineNameRun,
  type OutlineRow,
  type Workspace,
} from "@lode/core";
import type { HiddenFieldItem, HiddenFieldsController } from "./hidden-fields-state.ts";
import { viewAccountFor } from "./node-view-helpers.ts";

/**
 * Materialization-invariant identity for a node address in Desktop UI state (`pathKey`, selection,
 * `expandedOverrides`, `ViewToolbarController`, focus): reads the exact `NodeId` the address holds
 * or will allocate on next materialization (including 2nd+ template copy generations `#1`, `#2`, ...),
 * so UI state keyed by path survives materialization at every generation without migration.
 */
export function stableAddressKey(replica: Workspace, address: NodeAddress): string {
  return replica.readStableId(address);
}

/** Full occurrence path of materialization-invariant node keys from the enclosing pane root down to a specific row. */
export type NodePath = readonly string[];

export const pathKeyOf = (path: NodePath): string => path.join("/");

export const extendPath = (path: NodePath, segment: string): NodePath => [...path, segment];

export type TreeRow = {
  line: OutlineRow;
  /** Occurrence path from the pane root to this row (distinguishes duplicate references). */
  path: NodePath;
  /** Materialization-invariant node key (`stableAddressKey(replica, line.node)`). */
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
  hiddenFields: readonly HiddenFieldItem[];
  children: TreeRow[];
};

export type BuildOutlineOptions = Readonly<{
  /** Path from pane root to `root` (defaults to `[stableAddressKey(replica, root)]`). Used for path-keyed state and cross-view cycle detection. */
  rootPath?: NodePath;
  viewItems?: NodeViewItems;
  accountId?: string;
  isTrashRoot?: boolean;
  /** Suppresses hidden-field partitioning inside search expressions. */
  inSearchExpression?: boolean;
  /** Pane-scoped hidden-field visibility state; when provided, hidden fields are excluded from `visible` and returned in `hiddenRoots` / `row.hiddenFields`. */
  hiddenFields?: HiddenFieldsController;
  /** Filters depth-0 host field tuples (`"only"` for host own-fields zone above non-outline views, `"exclude"` for the non-outline view body). */
  rootTupleMode?: "all" | "only" | "exclude";
  /** Table rows start collapsed at top level (depth 0) until explicitly expanded, matching the reference system. */
  defaultCollapseTopLevel?: boolean;
  /** Tuple definitions already shown as columns in an enclosing Table are omitted from depth-0 expanded children. */
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
}>;

function isViewEligibleNode(replica: Workspace, line: OutlineRow, isTrashRoot: boolean): boolean {
  return (
    !isTrashRoot &&
    line.kind !== "tuple" &&
    !sameAddress(line.node, replica.system.schema) &&
    !sameAddress(line.node, replica.system.trash)
  );
}

function viewItemRows(replica: Workspace, parent: NodeAddress, viewItems: NodeViewItems): OutlineRow[] {
  const outline = replica.readOutline(parent);
  const childByKey = new Map(outline.rows.map((row) => [addressKey(row.node), row]));
  return viewItems.items.map((item) => {
    const existing = item.source === "child" ? childByKey.get(addressKey(item.address)) : undefined;
    if (existing !== undefined) {
      return existing;
    }
    const header = replica.readNodeHeader(item.address);
    const sub = replica.readOutline(item.address);
    const isSearch = header.kind === "search";
    return {
      parent,
      node: item.address,
      link: item.link,
      ...header,
      canEditName: header.canEditName && (!header.isFieldDefinition || item.link === "original"),
      kind: isSearch ? "search" : undefined,
      definition: undefined,
      hasChildren: sub.rows.length > 0 || sub.input !== undefined || isSearch,
      canBecomeTuple: false,
      offersChildInput: !isSearch && sub.offersChildInput,
      canDelete: false,
      canPromote: false,
      canSetAlias: false,
      hasAlias: false,
    };
  });
}

function filterDisplayedColumnTuples(
  rows: readonly OutlineRow[],
  excludeFieldDefinitions: ReadonlySet<NodeId> | undefined,
): readonly OutlineRow[] {
  return excludeFieldDefinitions === undefined || excludeFieldDefinitions.size === 0
    ? rows
    : rows.filter(
        (child) =>
          child.kind !== "tuple" ||
          child.definition === undefined ||
          isProjected(child.definition) ||
          !excludeFieldDefinitions.has(child.definition),
      );
}

// Matches the reference system (`Mv`): offer a trailing input on the root, when empty, when every
// displayed child comes from a template (`hasTemplate && ownChildren.length === 0`), or when the
// last child is a horizontal field tuple (`isLastChildTuple`).
function showsTrailingChildInput(
  offersChildInput: boolean,
  isSearch: boolean,
  isRoot: boolean,
  isVerticalTuple: boolean,
  rows: readonly TreeRow[],
): boolean {
  return (
    offersChildInput &&
    !isSearch &&
    (isRoot ||
      rows.length === 0 ||
      (!isVerticalTuple &&
        (!rows.some((child) => child.line.template === undefined) || rows.at(-1)!.isHorizontalTuple)))
  );
}

export function buildOutlineTree(
  replica: Workspace,
  root: NodeAddress,
  expandedOverrides: ReadonlyMap<string, boolean>,
  options: BuildOutlineOptions = {},
): { roots: TreeRow[]; hiddenRoots: readonly HiddenFieldItem[]; visible: TreeRow[]; showsChildInput: boolean } {
  const {
    rootPath = [stableAddressKey(replica, root)],
    viewItems,
    isTrashRoot = false,
    inSearchExpression = false,
    hiddenFields,
    rootTupleMode = "all",
    defaultCollapseTopLevel = false,
    excludeFieldDefinitions,
  } = options;
  const accountId = "accountId" in options ? options.accountId : viewAccountFor(replica);
  const visible: TreeRow[] = [];

  function visit(
    parent: NodeAddress,
    parentPath: NodePath,
    rawLines: readonly OutlineRow[],
    depth: number,
    grandparent?: NodeAddress,
  ): { rows: TreeRow[]; hiddenItems: readonly HiddenFieldItem[] } {
    const scopedLines =
      depth !== 0 || rootTupleMode === "all"
        ? rawLines
        : rootTupleMode === "only"
          ? rawLines.filter((line) => line.kind === "tuple" && line.definition !== undefined)
          : rawLines.filter((line) => !(line.kind === "tuple" && line.definition !== undefined));
    const skipHiddenPartition = depth === 0 && rootTupleMode === "exclude";
    const partitioned =
      hiddenFields === undefined || skipHiddenPartition
        ? { visibleLines: scopedLines, hiddenItems: [] as readonly HiddenFieldItem[] }
        : hiddenFields.partitionLines(replica, parent, parentPath, scopedLines, {
            isTrashRoot,
            inSearchExpression,
          });
    const lines = partitioned.visibleLines;
    const rows: TreeRow[] = [];
    for (const [index, line] of lines.entries()) {
      const nodeKey = stableAddressKey(replica, line.node);
      const rowPath = extendPath(parentPath, nodeKey);
      const pathKey = pathKeyOf(rowPath);
      const isTuple = line.kind === "tuple";
      const isVerticalTuple = isTuple && replica.isTupleVertical(line.node);
      const isHorizontalTuple = isTuple && !isVerticalTuple;
      const viewEligible = isViewEligibleNode(replica, line, isTrashRoot);
      const isSearchLine = viewEligible && line.kind === "search";
      const nodeView = viewEligible ? replica.readNodeView(line.node, accountId) : undefined;
      const isCustomView = nodeView !== undefined && nodeView.config.viewType !== "outline";
      const hasInlineView =
        isSearchLine ||
        (nodeView !== undefined &&
          (isCustomView || nodeView.config.filters.length > 0 || nodeView.config.sort.length > 0));
      const excludeAtDepth = depth === 0 ? excludeFieldDefinitions : undefined;
      const filtersColumns =
        !isSearchLine &&
        !isHorizontalTuple &&
        line.hasChildren &&
        excludeAtDepth !== undefined &&
        excludeAtDepth.size > 0;
      const hasVisibleChildren = isHorizontalTuple
        ? false
        : filtersColumns
          ? replica
              .readChildStructure(line.node)
              .some(
                (child) =>
                  !child.isTuple ||
                  child.definition === undefined ||
                  isProjected(child.definition) ||
                  !excludeAtDepth.has(child.definition),
              )
          : line.hasChildren;
      // The reference system opens vertical fields by default. Ordinary rows, including projected
      // template children and inline field values, reveal their children only when expanded.
      const defaultExpanded = line.kind === "tuple" && hasVisibleChildren && !(defaultCollapseTopLevel && depth === 0);
      const canExpand =
        !isHorizontalTuple &&
        (hasVisibleChildren || line.offersChildInput || hasInlineView) &&
        !parentPath.includes(nodeKey);
      const expanded = canExpand && (expandedOverrides.get(pathKey) ?? defaultExpanded);
      const previousRow = index > 0 ? rows[index - 1] : undefined;
      const row: TreeRow = {
        line,
        path: rowPath,
        key: nodeKey,
        pathKey,
        depth,
        siblingIndex: index,
        siblingCount: lines.length,
        grandparent,
        previousSibling: previousRow?.line,
        previousSiblingPathKey: previousRow?.pathKey,
        previousSiblingExpanded: previousRow?.expanded,
        nextSibling: index + 1 < lines.length ? lines[index + 1] : undefined,
        hasVisibleChildren,
        isHorizontalTuple,
        showsChildInput: false,
        canExpand,
        expanded,
        nodeView,
        hiddenFields: [],
        children: [],
      };
      rows.push(row);
      visible.push(row);
      if (expanded) {
        if (viewEligible && hasInlineView) {
          const childViewItems = replica.readViewItems(line.node, accountId);
          row.viewItems = childViewItems;
          if (isCustomView) {
            continue;
          }
          const viewRows = viewItemRows(replica, line.node, childViewItems);
          const filteredViewRows =
            !isSearchLine && excludeAtDepth !== undefined && excludeAtDepth.size > 0
              ? filterDisplayedColumnTuples(viewRows, excludeAtDepth)
              : viewRows;
          const childResult = visit(line.node, rowPath, filteredViewRows, depth + 1, parent);
          row.children = childResult.rows;
          row.hiddenFields = childResult.hiddenItems;
        } else if (filtersColumns) {
          const childResult = visit(
            line.node,
            rowPath,
            filterDisplayedColumnTuples(replica.readOutline(line.node).rows, excludeAtDepth),
            depth + 1,
            parent,
          );
          row.children = childResult.rows;
          row.hiddenFields = childResult.hiddenItems;
        } else if (line.hasChildren) {
          const childResult = visit(line.node, rowPath, replica.readOutline(line.node).rows, depth + 1, parent);
          row.children = childResult.rows;
          row.hiddenFields = childResult.hiddenItems;
        }
        row.showsChildInput = showsTrailingChildInput(
          line.offersChildInput,
          line.kind === "search",
          false,
          isVerticalTuple,
          row.children,
        );
      }
    }
    return { rows, hiddenItems: partitioned.hiddenItems };
  }

  const outline = replica.readOutline(root);
  const isSearch = replica.readNodeHeader(root).kind === "search";
  const useViewItems =
    viewItems !== undefined &&
    (isSearch || viewItems.view.config.filters.length > 0 || viewItems.view.config.sort.length > 0);
  const top = visit(root, rootPath, useViewItems ? viewItemRows(replica, root, viewItems) : outline.rows, 0);
  return {
    roots: top.rows,
    hiddenRoots: top.hiddenItems,
    visible,
    showsChildInput: showsTrailingChildInput(outline.offersChildInput, isSearch, true, false, top.rows),
  };
}

/** Display text of a node's runs, substituting inline mention captions and inline dates for their placeholder anchors. */
export function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.caption ?? run.date ?? run.text).join("");
}

/** Raw UTF-16 storage length of a node's runs (each inline mention/date anchor counts as 1 code unit). */
export function runsTextLength(runs: readonly OutlineNameRun[]): number {
  let total = 0;
  for (const run of runs) {
    total += run.text.length;
  }
  return total;
}
