// Purpose: Builds the editor's visible outline rows (including filtered/sorted/search views and inline table nodes) and reads their text runs.

import {
  addressKey,
  type NodeAddress,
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
  canExpand: boolean;
  expanded: boolean;
  children: TreeRow[];
};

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

export function buildOutlineTree(
  replica: Workspace,
  root: NodeAddress,
  expandedOverrides: ReadonlyMap<string, boolean>,
  viewItems?: NodeViewItems,
  accountId = "local",
): { roots: TreeRow[]; visible: TreeRow[]; offersChildInput: boolean } {
  const visible: TreeRow[] = [];
  const path = new Set<string>();

  function visit(
    parent: NodeAddress,
    lines: readonly OutlineRow[],
    depth: number,
    grandparent?: NodeAddress,
  ): TreeRow[] {
    const parentKey = addressKey(parent);
    path.add(parentKey);
    const rows: TreeRow[] = [];
    for (const [index, line] of lines.entries()) {
      const key = addressKey(line.node);
      const isInlineTable =
        line.kind !== "tuple" && replica.readNodeView(line.node, accountId).config.viewType === "table";
      const isSearchLine = line.kind === "search";
      const defaultExpanded = (line.hasChildren || isInlineTable) && line.kind !== "journal" && !isSearchLine;
      const canExpand = (line.hasChildren || line.offersChildInput || isSearchLine || isInlineTable) && !path.has(key);
      const expanded = canExpand && (expandedOverrides.get(key) ?? defaultExpanded);
      const row: TreeRow = {
        line,
        key,
        depth,
        siblingIndex: index,
        siblingCount: lines.length,
        grandparent,
        previousSibling: index > 0 ? lines[index - 1] : undefined,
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
        } else if (line.hasChildren) {
          row.children = visit(line.node, replica.readOutline(line.node).rows, depth + 1, parent);
        }
      }
    }
    path.delete(parentKey);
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
