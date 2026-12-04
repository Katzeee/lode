// Purpose: Walks workspace containers for sidebar trees, quick search, Today node lookup, and persisted pins.

import {
  addressKey,
  create,
  editLineText,
  type NodeAddress,
  type OutlineNameRun,
  type OutlineRow,
  type Workspace,
} from "@lode/core";

export type TreeRow = {
  line: OutlineRow;
  key: string;
  depth: number;
  grandparent: NodeAddress | undefined;
  previousSibling: OutlineRow | undefined;
  expanded: boolean;
  children: TreeRow[];
};

export function buildOutlineTree(
  replica: Workspace,
  root: NodeAddress,
  collapsed: ReadonlySet<string>,
): { roots: TreeRow[]; visible: TreeRow[] } {
  const visible: TreeRow[] = [];
  const path = new Set<string>();

  function visit(parent: NodeAddress, depth: number, grandparent?: NodeAddress): TreeRow[] {
    const parentKey = addressKey(parent);
    path.add(parentKey);
    const lines = replica.readOutline(parent).rows;
    const rows: TreeRow[] = [];
    for (const [index, line] of lines.entries()) {
      const key = addressKey(line.node);
      const expanded = line.hasChildren && !collapsed.has(key) && !path.has(key);
      const row: TreeRow = {
        line,
        key,
        depth,
        grandparent,
        previousSibling: index > 0 ? lines[index - 1] : undefined,
        expanded,
        children: [],
      };
      rows.push(row);
      visible.push(row);
      if (expanded) {
        row.children = visit(line.node, depth + 1, parent);
      }
    }
    path.delete(parentKey);
    return rows;
  }

  return { roots: visit(root, 0), visible };
}

export type SearchEntry = Readonly<{
  address: NodeAddress;
  key: string;
  name: string;
  tags: readonly string[];
  container: "home" | "schema" | "trash";
}>;

export function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.text).join("");
}

export function todayIsoDate(): string {
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function findOrCreateTodayNode(replica: Workspace): NodeAddress {
  const label = todayIsoDate();
  const home = replica.system.home;
  const existing = replica.readOutline(home).rows.find((row) => plainText(row.name).trim() === label);
  if (existing !== undefined) {
    return existing.node;
  }
  const created = replica.execute(create, home);
  if (created === undefined) {
    return home;
  }
  const createdRow = replica.readOutline(home).rows.find((row) => addressKey(row.node) === addressKey(created));
  if (createdRow !== undefined) {
    replica.execute(editLineText, createdRow, [{ insert: label }]);
  }
  return created;
}

export function collectSearchEntries(replica: Workspace): SearchEntry[] {
  const entries: SearchEntry[] = [];
  const seen = new Set<string>();
  const containers: readonly (readonly ["home" | "schema" | "trash", NodeAddress])[] = [
    ["home", replica.system.home],
    ["schema", replica.system.schema],
    ["trash", replica.system.trash],
  ];

  function visit(parent: NodeAddress, container: "home" | "schema" | "trash", depth: number): void {
    if (depth > 8) {
      return;
    }
    for (const row of replica.readOutline(parent).rows) {
      const key = addressKey(row.node);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      entries.push({
        address: row.node,
        key,
        name: plainText(row.name),
        tags: row.tags.map((tag) => plainText(tag.name)),
        container,
      });
      if (row.hasChildren) {
        visit(row.node, container, depth + 1);
      }
    }
  }

  for (const [container, root] of containers) {
    visit(root, container, 0);
  }
  return entries;
}

export function findNodeByKey(replica: Workspace, targetKey: string): NodeAddress | undefined {
  for (const root of [replica.system.home, replica.system.schema, replica.system.trash]) {
    if (addressKey(root) === targetKey) {
      return root;
    }
  }
  return collectSearchEntries(replica).find((entry) => entry.key === targetKey)?.address;
}

function pinStorageKey(directory: string): string {
  return `lode:pinned:${directory}`;
}

export function loadPinnedKeys(directory: string): string[] {
  try {
    const raw = window.localStorage.getItem(pinStorageKey(directory));
    if (raw === null) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function savePinnedKeys(directory: string, keys: readonly string[]): void {
  try {
    window.localStorage.setItem(pinStorageKey(directory), JSON.stringify(keys));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}
