// Purpose: Builds the editor's visible outline rows and reads their text runs.

import { addressKey, type NodeAddress, type OutlineNameRun, type OutlineRow, type Workspace } from "@lode/core";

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

export function buildOutlineTree(
  replica: Workspace,
  root: NodeAddress,
  expandedOverrides: ReadonlyMap<string, boolean>,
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
      const defaultExpanded = line.hasChildren && line.kind !== "journal";
      const canExpand = (line.hasChildren || line.offersChildInput) && !path.has(key);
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
      if (expanded && line.hasChildren) {
        row.children = visit(line.node, replica.readOutline(line.node).rows, depth + 1, parent);
      }
    }
    path.delete(parentKey);
    return rows;
  }

  const outline = replica.readOutline(root);
  return { roots: visit(root, outline.rows, 0), visible, offersChildInput: outline.offersChildInput };
}

export function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.text).join("");
}
