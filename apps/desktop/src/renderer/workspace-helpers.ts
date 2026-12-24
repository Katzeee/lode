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
  /** Present when this row is a direct live-search result (top-level search, Supertag table, or inline expanded search). */
  searchList?: Readonly<{ primarySupertag?: NodeId; parentPathKey: string }>;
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
  /** Pins a freshly materialized search-draft row under `parentPathKey` until its initial edit session ends so filtered views keep a real `OutlineRow` mounted. */
  pinnedRow?: Readonly<{ parentPathKey: string; owner: NodeAddress; node: NodeAddress; nodeKey: string }>;
}>;

function isViewEligibleNode(replica: Workspace, line: OutlineRow, isTrashRoot: boolean): boolean {
  return (
    !isTrashRoot &&
    line.kind !== "tuple" &&
    !sameAddress(line.node, replica.system.schema) &&
    !sameAddress(line.node, replica.system.trash)
  );
}

function buildSearchResultRow(
  replica: Workspace,
  parent: NodeAddress,
  address: NodeAddress,
  link: OutlineRow["link"],
): OutlineRow {
  const header = replica.readNodeHeader(address);
  const sub = replica.readOutline(address);
  const isSearch = header.kind === "search";
  return {
    parent,
    node: address,
    link,
    ...header,
    canEditName: header.canEditName && (!header.isFieldDefinition || link === "original"),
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
}

function viewItemRows(replica: Workspace, parent: NodeAddress, viewItems: NodeViewItems): OutlineRow[] {
  const childByKey = new Map(replica.readOutline(parent).rows.map((row) => [addressKey(row.node), row]));
  return viewItems.items.map(
    (item) =>
      (item.source === "child" ? childByKey.get(addressKey(item.address)) : undefined) ??
      buildSearchResultRow(replica, parent, item.address, item.link),
  );
}

const isExcludedColumnTuple = (
  definition: NodeAddress | undefined,
  excluded: ReadonlySet<NodeId> | undefined,
): boolean => definition !== undefined && !isProjected(definition) && excluded?.has(definition) === true;

const filterDisplayedColumnTuples = (
  rows: readonly OutlineRow[],
  excluded: ReadonlySet<NodeId> | undefined,
): readonly OutlineRow[] =>
  excluded === undefined || excluded.size === 0
    ? rows
    : rows.filter((child) => child.kind !== "tuple" || !isExcludedColumnTuple(child.definition, excluded));

type LevelInputPolicy = Readonly<{
  offersChildInput: boolean;
  isSearch: boolean;
  primarySupertag?: NodeId;
  isVerticalTuple: boolean;
}>;

// Matches the reference system (`Tv` -> `Mv` before `hO`): decide trailing child input on the
// view/column-filtered list before hidden-field partitioning, so toggling field visibility never
// adds or removes the input row.
function showsTrailingChildInput(
  replica: Workspace,
  level: LevelInputPolicy,
  isRoot: boolean,
  lines: readonly OutlineRow[],
): boolean {
  const last = lines.at(-1);
  return (
    level.offersChildInput &&
    !level.isSearch &&
    (isRoot ||
      last === undefined ||
      (!level.isVerticalTuple &&
        (!lines.some((line) => line.template === undefined) ||
          (last.kind === "tuple" && !replica.isTupleVertical(last.node)))))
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
    pinnedRow,
  } = options;
  const accountId = "accountId" in options ? options.accountId : viewAccountFor(replica);
  const visible: TreeRow[] = [];

  function visit(
    parent: NodeAddress,
    parentPath: NodePath,
    rawLines: readonly OutlineRow[],
    depth: number,
    level: LevelInputPolicy,
    grandparent?: NodeAddress,
  ): { rows: TreeRow[]; hiddenItems: readonly HiddenFieldItem[]; showsChildInput: boolean } {
    const scopedLines =
      depth !== 0 || rootTupleMode === "all"
        ? rawLines
        : rootTupleMode === "only"
          ? rawLines.filter((line) => line.kind === "tuple" && line.definition !== undefined)
          : rawLines.filter((line) => !(line.kind === "tuple" && line.definition !== undefined));
    const showsChildInput = showsTrailingChildInput(replica, level, depth === 0, scopedLines);
    const curParentPathKey = pathKeyOf(parentPath);
    const withPinnedLines =
      pinnedRow !== undefined &&
      level.isSearch &&
      !(depth === 0 && rootTupleMode === "only") &&
      pinnedRow.parentPathKey === curParentPathKey &&
      !scopedLines.some((line) => stableAddressKey(replica, line.node) === pinnedRow.nodeKey) &&
      replica.readOutline(pinnedRow.owner).rows.some((row) => sameAddress(row.node, pinnedRow.node))
        ? [...scopedLines, buildSearchResultRow(replica, parent, pinnedRow.node, "original")]
        : scopedLines;
    const skipHiddenPartition = depth === 0 && rootTupleMode === "exclude";
    const partitioned =
      hiddenFields === undefined || skipHiddenPartition
        ? { visibleLines: withPinnedLines, hiddenItems: [] as readonly HiddenFieldItem[] }
        : hiddenFields.partitionLines(replica, parent, parentPath, withPinnedLines, {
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
      const hasExcluded = excludeAtDepth !== undefined && excludeAtDepth.size > 0;
      const filtersColumns = !isSearchLine && !isHorizontalTuple && line.hasChildren && hasExcluded;
      const hasVisibleChildren = isHorizontalTuple
        ? false
        : filtersColumns
          ? replica
              .readChildStructure(line.node)
              .some((child) => !child.isTuple || !isExcludedColumnTuple(child.definition, excludeAtDepth))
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
        ...(level.isSearch
          ? { searchList: { primarySupertag: level.primarySupertag, parentPathKey: curParentPathKey } }
          : {}),
        hiddenFields: [],
        children: [],
      };
      rows.push(row);
      visible.push(row);
      if (expanded) {
        let childLines: readonly OutlineRow[];
        let childPrimarySupertag: NodeId | undefined;
        if (viewEligible && hasInlineView) {
          const childViewItems = replica.readViewItems(line.node, accountId);
          row.viewItems = childViewItems;
          childPrimarySupertag = childViewItems.primarySupertag;
          if (isCustomView) {
            continue;
          }
          const viewRows = viewItemRows(replica, line.node, childViewItems);
          childLines = !isSearchLine && hasExcluded ? filterDisplayedColumnTuples(viewRows, excludeAtDepth) : viewRows;
        } else {
          const rawChildren = line.hasChildren ? replica.readOutline(line.node).rows : [];
          childLines = filtersColumns ? filterDisplayedColumnTuples(rawChildren, excludeAtDepth) : rawChildren;
        }
        const childResult = visit(
          line.node,
          rowPath,
          childLines,
          depth + 1,
          {
            offersChildInput: line.offersChildInput,
            isSearch: line.kind === "search",
            primarySupertag: line.kind === "search" ? childPrimarySupertag : undefined,
            isVerticalTuple,
          },
          parent,
        );
        row.children = childResult.rows;
        row.hiddenFields = childResult.hiddenItems;
        row.showsChildInput = childResult.showsChildInput;
      }
    }
    return { rows, hiddenItems: partitioned.hiddenItems, showsChildInput };
  }

  const outline = replica.readOutline(root);
  const isSearch = replica.readNodeHeader(root).kind === "search" || viewItems?.isSearch === true;
  const useViewItems =
    viewItems !== undefined &&
    (isSearch || viewItems.view.config.filters.length > 0 || viewItems.view.config.sort.length > 0);
  const top = visit(root, rootPath, useViewItems ? viewItemRows(replica, root, viewItems) : outline.rows, 0, {
    offersChildInput: outline.offersChildInput,
    isSearch,
    primarySupertag: isSearch ? viewItems?.primarySupertag : undefined,
    isVerticalTuple: false,
  });
  return { roots: top.rows, hiddenRoots: top.hiddenItems, visible, showsChildInput: top.showsChildInput };
}

/** Display text of a node's runs, substituting inline mention captions and inline dates for their placeholder anchors. */
export function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.caption ?? run.date ?? run.text).join("");
}

/** Raw UTF-16 storage length of a node's runs (each inline mention/date anchor counts as 1 code unit). */
export function runsTextLength(runs: readonly OutlineNameRun[]): number {
  return runs.reduce((total, run) => total + run.text.length, 0);
}
