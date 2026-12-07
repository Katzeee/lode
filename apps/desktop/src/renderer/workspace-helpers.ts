// Purpose: Builds the editor's visible outline rows (including filtered/sorted/search views, inline table nodes, and table-column tuple filtering) and reads their text runs.

import {
  addressKey,
  isProjected,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type OutlineNameRun,
  type OutlineRow,
  type Workspace,
} from "@lode/core";

export type TreeRow = {
  line: OutlineRow;
  key: string;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
  grandparent: NodeAddress | undefined;
  previousSibling: OutlineRow | undefined;
  hasVisibleChildren: boolean;
  canExpand: boolean;
  expanded: boolean;
  children: TreeRow[];
};

export type BuildOutlineOptions = Readonly<{
  viewItems?: NodeViewItems;
  accountId?: string;
  /** Table rows start collapsed at top level (depth 0) until explicitly expanded, matching the reference system. */
  defaultCollapseTopLevel?: boolean;
  /** Tuple definitions already shown as columns in an enclosing Table are omitted from depth-0 expanded children. */
  excludeFieldDefinitions?: ReadonlySet<NodeId>;
  /** Ancestor node keys from enclosing Outline/Table views so cross-view reference cycles cannot expand infinitely. */
  ancestorPath?: ReadonlySet<string>;
}>;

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
    const isSearch = replica.readLiveSearch(item.address) !== undefined;
    return {
      parent,
      node: item.address,
      link: item.link,
      ...header,
      kind: isSearch ? "search" : undefined,
      definition: undefined,
      hasChildren: sub.rows.length > 0 || sub.input !== undefined || isSearch,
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

export function buildOutlineTree(
  replica: Workspace,
  root: NodeAddress,
  expandedOverrides: ReadonlyMap<string, boolean>,
  options: BuildOutlineOptions = {},
): { roots: TreeRow[]; visible: TreeRow[]; offersChildInput: boolean } {
  const {
    viewItems,
    accountId = "local",
    defaultCollapseTopLevel = false,
    excludeFieldDefinitions,
    ancestorPath,
  } = options;
  const visible: TreeRow[] = [];
  const path = new Set<string>(ancestorPath);

  function visit(
    parent: NodeAddress,
    lines: readonly OutlineRow[],
    depth: number,
    grandparent?: NodeAddress,
  ): TreeRow[] {
    const parentKey = addressKey(parent);
    const addedParent = !path.has(parentKey);
    path.add(parentKey);
    const rows: TreeRow[] = [];
    for (const [index, line] of lines.entries()) {
      const key = addressKey(line.node);
      const isInlineTable =
        line.kind !== "tuple" && replica.readNodeView(line.node, accountId).config.viewType === "table";
      const isSearchLine = line.kind === "search";
      const excludeAtDepth = depth === 0 ? excludeFieldDefinitions : undefined;
      const filteredDirectChildren =
        !isSearchLine && line.hasChildren && excludeAtDepth !== undefined && excludeAtDepth.size > 0
          ? filterDisplayedColumnTuples(replica.readOutline(line.node).rows, excludeAtDepth)
          : undefined;
      const hasVisibleChildren =
        filteredDirectChildren !== undefined ? filteredDirectChildren.length > 0 : line.hasChildren;
      const collapseByDefault = defaultCollapseTopLevel && depth === 0;
      const defaultExpanded =
        !collapseByDefault && (hasVisibleChildren || isInlineTable) && line.kind !== "journal" && !isSearchLine;
      const canExpand =
        (hasVisibleChildren || line.offersChildInput || isSearchLine || isInlineTable) && !path.has(key);
      const expanded = canExpand && (expandedOverrides.get(key) ?? defaultExpanded);
      const row: TreeRow = {
        line,
        key,
        depth,
        siblingIndex: index,
        siblingCount: lines.length,
        grandparent,
        previousSibling: index > 0 ? lines[index - 1] : undefined,
        hasVisibleChildren,
        canExpand,
        expanded,
        children: [],
      };
      rows.push(row);
      visible.push(row);
      if (expanded && !isInlineTable) {
        if (isSearchLine) {
          const searchItems = replica.readViewItems(line.node, accountId);
          row.children = visit(line.node, viewItemRows(replica, line.node, searchItems), depth + 1, parent);
        } else if (filteredDirectChildren !== undefined) {
          row.children = visit(line.node, filteredDirectChildren, depth + 1, parent);
        } else if (line.hasChildren) {
          row.children = visit(line.node, replica.readOutline(line.node).rows, depth + 1, parent);
        }
      }
    }
    if (addedParent) {
      path.delete(parentKey);
    }
    return rows;
  }

  const outline = replica.readOutline(root);
  const isSearch = replica.readLiveSearch(root) !== undefined;
  const useViewItems =
    viewItems !== undefined &&
    (isSearch || viewItems.view.config.filters.length > 0 || viewItems.view.config.sort.length > 0);
  if (!useViewItems) {
    return { roots: visit(root, outline.rows, 0), visible, offersChildInput: outline.offersChildInput };
  }

  return {
    roots: visit(root, viewItemRows(replica, root, viewItems), 0),
    visible,
    offersChildInput: !isSearch && outline.offersChildInput,
  };
}

export function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.text).join("");
}
