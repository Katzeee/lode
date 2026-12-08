// Purpose: Edits generic shared and personal node views (view type, columns, filters, sort, save for everyone, and discard personal override).

import { kindRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { moveChildTo } from "../operations/owner.ts";
import { addTemplate } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { personalView, sharedView, tableFieldDefaults, workspaceEditors } from "../store/facts.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { initialTableColumnsForNode, isValidTableFieldDefault } from "../views/columns.ts";
import { acceptsViewConfig } from "../views/validate.ts";
import {
  personalViewRead,
  readNodeView,
  sharedViewRead,
  sortedListedChildren,
  tableFieldDefaultEntriesRead,
} from "../views/reads.ts";
import {
  normalizeNodeViewConfig,
  sameNodeViewConfig,
  type NodeViewConfig,
  type ViewFilter,
  type ViewSort,
  type ViewType,
} from "../views/view.ts";
import { nodeForWrite } from "./address.ts";

function canEditViewAt(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  const node = storedNode(resolved);
  return (
    isPresent(graph, node) &&
    !isSystemNode(graph.system, node) &&
    !isNavigationContainer(graph.system, node) &&
    !isHomepageContainer(graph, node) &&
    !isOptionalFieldsContainer(graph, node) &&
    !isInTrash(graph, node) &&
    (!isProjected(resolved) || showsProjectedRow(graph, resolved))
  );
}

function needsSharedSortReorder(graph: Graph, resolved: NodeAddress, config: NodeViewConfig): boolean {
  if (kindAt(graph, resolved) === "search" || config.sort.length === 0 || config.filters.length > 0) {
    return false;
  }
  const host = storedNode(resolved);
  const listed = listedNodes(graph, host);
  if (listed.length <= 1) {
    return false;
  }
  const sorted = sortedListedChildren(graph, host, config.sort);
  return listed.some((id, index) => id !== sorted[index]);
}

/**
 * Matches the reference system's `Cg.refresh → reOrderListByCurrentSort`: when a non-search node's
 * shared default view has an active sort and no filters, writes the sorted order back to the node's
 * real listed children using Loro list moves so Undo reverts both the view and the child order.
 */
function applySharedSortWriteBack(writer: Writer, node: NodeId, config: NodeViewConfig): boolean {
  const { graph } = writer;
  if (kindRead(graph, node) === "search" || config.sort.length === 0 || config.filters.length > 0) {
    return false;
  }
  const listed = listedNodes(graph, node);
  if (listed.length <= 1) {
    return false;
  }
  const sorted = sortedListedChildren(graph, node, config.sort);
  if (listed.every((id, index) => id === sorted[index])) {
    return false;
  }
  let moved = false;
  for (let position = 0; position < sorted.length; position++) {
    const target = sorted[position]!;
    if (listedNodes(graph, node)[position] === target) {
      continue;
    }
    if (moveChildTo(writer, target, node, node, position)) {
      moved = true;
    }
  }
  return moved;
}

/**
 * Appends newly chosen columns onto `host`'s Observed-Remove `tableFieldDefaults` without removing
 * hidden/cleared ones, so concurrent adoptions across replicas merge deterministically and each
 * replica's Undo withdraws only its own adoption.
 */
function adoptTableFields(writer: Writer, host: NodeId, columns: readonly NodeId[]): void {
  for (const field of columns) {
    if (writer.graph.store.has(field) && !isSystemNode(writer.graph.system, field)) {
      writer.touch(host);
      tableFieldDefaults.add(writer.graph.store, host, field, writer.command);
    }
  }
}

/** Replaces the full view config for a node (personal override when `accountId` is provided, else shared default). */
export function setNodeView(writer: Writer, address: NodeAddress, config: NodeViewConfig, accountId?: string): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const normalized = normalizeNodeViewConfig(config);
  const resolved = resolveAddress(graph, address);
  const current = readNodeView(graph, resolved, accountId);
  if (!acceptsViewConfig(graph, current.config, normalized)) {
    return false;
  }
  const configChanged =
    !(accountId === undefined ? current.hasSharedDefault : current.hasPersonalOverride) ||
    !sameNodeViewConfig(current.config, normalized);
  const flushCurrentSort =
    accountId === undefined &&
    current.source === "shared" &&
    normalized.sort.length < current.config.sort.length &&
    needsSharedSortReorder(graph, resolved, current.config);
  const sortWriteBackNeeded = accountId === undefined && needsSharedSortReorder(graph, resolved, normalized);
  if (!configChanged && !flushCurrentSort && !sortWriteBackNeeded) {
    return false;
  }
  const node = nodeForWrite(writer, address);
  if (node === undefined) {
    return false;
  }
  let changed = false;
  // Matches the reference system's Remove sort (`reOrderListByCurrentSort` before clearing sort) so
  // edits made while sorted (e.g. renames) are persisted before dropping the sort criterion.
  if (flushCurrentSort && applySharedSortWriteBack(writer, node, current.config)) {
    changed = true;
  }
  if (configChanged) {
    writer.touch(node);
    if (accountId !== undefined) {
      personalView.write(graph.store, node, accountId, writer.command, normalized);
    } else {
      sharedView.write(graph.store, node, writer.command, normalized);
    }
    if (normalized.columns !== undefined) {
      adoptTableFields(writer, node, normalized.columns);
    }
    changed = true;
  }
  if (accountId === undefined && applySharedSortWriteBack(writer, node, normalized)) {
    changed = true;
  }
  return changed;
}

/**
 * Allocates one blank editable field definition owned unlisted by `host` when first switching a
 * node without existing fields to Table, matching the reference system's `initTableView →
 * addBlankColumnToTemplate`.
 */
function createBlankTableColumn(writer: Writer, host: NodeId): NodeId {
  const column = newNodeId();
  writer.create([{ id: column, parent: host, listed: false }]);
  addTemplate(writer, column, writer.graph.system.fieldDefinition);
  return column;
}

/**
 * Changes view type (`outline`, `table`, `cards`, `calendar`, `tabs`) while preserving existing
 * columns, filters, and sort. On the first switch to `table` while `columns` is still uninitialized
 * (`undefined`), initializes columns from the host's adopted `tableFieldDefaults` plus up to 5 total
 * fields from children (or creates one blank editable field column when none exist), and records the
 * adopted defaults on the host (matching `FA` / `SR → initTableView → setUpInitialTableFieldDefaults`).
 * An already-initialized column list (including explicit `[]`) is preserved unchanged.
 */
export function setViewType(writer: Writer, address: NodeAddress, viewType: ViewType, accountId?: string): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const current = readNodeView(graph, address, accountId);
  if (current.config.viewType === viewType) {
    return false;
  }
  if (viewType !== "table" || current.config.columns !== undefined) {
    return setNodeView(writer, address, normalizeNodeViewConfig({ ...current.config, viewType }), accountId);
  }
  const discovered = initialTableColumnsForNode(graph, address);
  // Validate the preview config before materializing or mutating host defaults so a refused switch leaves no writes or undo step.
  if (
    !acceptsViewConfig(
      graph,
      current.config,
      normalizeNodeViewConfig({ ...current.config, viewType, columns: discovered }),
    )
  ) {
    return false;
  }
  const host = nodeForWrite(writer, address);
  if (host === undefined) {
    return false;
  }
  const observedDefaults = tableFieldDefaultEntriesRead(graph, host);
  const columns = discovered.length > 0 ? discovered : [createBlankTableColumn(writer, host)];
  const kept = new Set(columns);
  const stale = observedDefaults.filter(
    (entry) => !kept.has(entry.field) && !isValidTableFieldDefault(graph, entry.field),
  );
  if (stale.length > 0) {
    writer.touch(host);
    tableFieldDefaults.removeEntries(graph.store, host, stale, writer.command);
  }
  return setNodeView(writer, host, normalizeNodeViewConfig({ ...current.config, viewType, columns }), accountId);
}

export function setViewSort(
  writer: Writer,
  address: NodeAddress,
  sort: readonly ViewSort[],
  accountId?: string,
): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const current = readNodeView(graph, address, accountId);
  return setNodeView(writer, address, { ...current.config, sort: [...sort] }, accountId);
}

export function setViewFilters(
  writer: Writer,
  address: NodeAddress,
  filters: readonly ViewFilter[],
  accountId?: string,
): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const current = readNodeView(graph, address, accountId);
  return setNodeView(writer, address, { ...current.config, filters: [...filters] }, accountId);
}

export function setViewColumns(
  writer: Writer,
  address: NodeAddress,
  columns: readonly NodeId[],
  accountId?: string,
): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const current = readNodeView(graph, address, accountId);
  return setNodeView(writer, address, { ...current.config, columns: [...columns] }, accountId);
}

/** Promotes `accountId`'s personal view override to the node's shared default and clears the personal draft (`Save for everyone`). */
export function savePersonalViewAsDefault(writer: Writer, address: NodeAddress, accountId: string): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const resolved = storedNode(resolveAddress(graph, address));
  const personal = personalViewRead(graph, resolved, accountId);
  if (personal === undefined) {
    return false;
  }
  const node = nodeForWrite(writer, address);
  if (node === undefined) {
    return false;
  }
  writer.touch(node);
  const normalized = normalizeNodeViewConfig(personal);
  const existingShared = sharedViewRead(graph, node);
  if (existingShared === undefined || !sameNodeViewConfig(existingShared, normalized)) {
    sharedView.write(graph.store, node, writer.command, normalized);
  }
  personalView.write(graph.store, node, accountId, writer.command, null);
  applySharedSortWriteBack(writer, node, normalized);
  return true;
}

/** Discards `accountId`'s personal view override so the node falls back to its shared default (or implicit Outline). */
export function discardPersonalView(writer: Writer, address: NodeAddress, accountId: string): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const resolved = storedNode(resolveAddress(graph, address));
  if (personalViewRead(graph, resolved, accountId) === undefined) {
    return false;
  }
  const node = nodeForWrite(writer, address);
  if (node === undefined) {
    return false;
  }
  writer.touch(node);
  personalView.write(graph.store, node, accountId, writer.command, null);
  return true;
}

/** Registers an editor account on the workspace root (2+ editors enable personal view drafts, matching the reference system). */
export function addWorkspaceEditor(writer: Writer, accountId: string): boolean {
  const normalized = accountId.trim();
  const { root } = writer.graph.system;
  if (normalized === "" || workspaceEditors.read(writer.graph.store, root, normalized)) {
    return false;
  }
  writer.touch(root);
  workspaceEditors.write(writer.graph.store, root, normalized, writer.command, true);
  return true;
}

/** Removes an editor account from the workspace root. */
export function removeWorkspaceEditor(writer: Writer, accountId: string): boolean {
  const normalized = accountId.trim();
  const { root } = writer.graph.system;
  if (normalized === "" || !workspaceEditors.read(writer.graph.store, root, normalized)) {
    return false;
  }
  writer.touch(root);
  workspaceEditors.write(writer.graph.store, root, normalized, writer.command, false);
  return true;
}
