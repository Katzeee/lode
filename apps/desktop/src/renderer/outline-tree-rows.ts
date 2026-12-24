// Purpose: Projects view items and pinned in-flight editing rows into OutlineRow entries for buildOutlineTree.

import {
  addressKey,
  sameAddress,
  type NodeAddress,
  type NodeViewItems,
  type OutlineRow,
  type Workspace,
} from "@lode/core";

/** Transiently pins a newly created editing row under `parentPathKey` so any filtered view keeps a real `OutlineRow` mounted. */
export type PinnedOutlineRow = Readonly<{
  parentPathKey: string;
  owner: NodeAddress;
  node: NodeAddress;
  nodeKey: string;
  anchorRowKey?: string;
  anchorSide?: "before" | "after";
}>;

export function buildSearchResultRow(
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

export function viewItemRows(replica: Workspace, parent: NodeAddress, viewItems: NodeViewItems): OutlineRow[] {
  const childByKey = new Map(replica.readOutline(parent).rows.map((row) => [addressKey(row.node), row]));
  return viewItems.items.map(
    (item) =>
      (item.source === "child" ? childByKey.get(addressKey(item.address)) : undefined) ??
      buildSearchResultRow(replica, parent, item.address, item.link),
  );
}

/** Inserts a still-live pinned editing row into `scopedLines` when a view filter currently hides it, preserving anchor placement. */
export function insertPinnedRow(
  replica: Workspace,
  parent: NodeAddress,
  parentPath: readonly string[],
  scopedLines: readonly OutlineRow[],
  pinnedRow: PinnedOutlineRow,
): readonly OutlineRow[] {
  if (scopedLines.some((line) => replica.readStableId(line.node) === pinnedRow.nodeKey)) {
    return scopedLines;
  }
  const liveOwnerRow = replica.readOutline(pinnedRow.owner).rows.find((row) => sameAddress(row.node, pinnedRow.node));
  if (liveOwnerRow === undefined) {
    return scopedLines;
  }
  const pinnedLine = sameAddress(pinnedRow.owner, parent)
    ? liveOwnerRow
    : buildSearchResultRow(replica, parent, pinnedRow.node, "original");
  if (pinnedRow.anchorRowKey !== undefined) {
    const anchorIdx = scopedLines.findIndex(
      (line) => [...parentPath, replica.readStableId(line.node)].join("/") === pinnedRow.anchorRowKey,
    );
    if (anchorIdx >= 0) {
      const insertAt = pinnedRow.anchorSide === "before" ? anchorIdx : anchorIdx + 1;
      return [...scopedLines.slice(0, insertAt), pinnedLine, ...scopedLines.slice(insertAt)];
    }
  }
  return [...scopedLines, pinnedLine];
}
