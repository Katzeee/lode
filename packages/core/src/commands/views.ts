// Purpose: Edits generic shared and personal node views (view type, columns, filters, sort, save for everyone, and discard personal override).

import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { personalView, sharedView } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { personalViewRead, readNodeView, sharedViewRead } from "../views/reads.ts";
import {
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
    !isInTrash(graph, node) &&
    (!isProjected(resolved) || showsProjectedRow(graph, resolved))
  );
}

/** Replaces the full view config for a node (personal override when `accountId` is provided, else shared default). */
export function setNodeView(writer: Writer, address: NodeAddress, config: NodeViewConfig, accountId?: string): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const current = readNodeView(graph, address, accountId);
  if (
    (accountId === undefined ? current.hasSharedDefault : current.hasPersonalOverride) &&
    sameNodeViewConfig(current.config, config)
  ) {
    return false;
  }
  const node = nodeForWrite(writer, address);
  if (node === undefined) {
    return false;
  }
  writer.touch(node);
  if (accountId !== undefined) {
    personalView.write(graph.store, node, accountId, writer.command, config);
  } else {
    sharedView.write(graph.store, node, writer.command, config);
  }
  return true;
}

/** Changes view type (`outline`, `table`, `cards`, `calendar`, `tabs`) while preserving existing columns, filters, and sort. */
export function setViewType(writer: Writer, address: NodeAddress, viewType: ViewType, accountId?: string): boolean {
  const { graph } = writer;
  if (!canEditViewAt(graph, address)) {
    return false;
  }
  const current = readNodeView(graph, address, accountId);
  return current.config.viewType === viewType
    ? false
    : setNodeView(writer, address, { ...current.config, viewType }, accountId);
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
  const existingShared = sharedViewRead(graph, node);
  if (existingShared === undefined || !sameNodeViewConfig(existingShared, personal)) {
    sharedView.write(graph.store, node, writer.command, personal);
  }
  personalView.write(graph.store, node, accountId, writer.command, null);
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
