// Purpose: Reads and writes the real, ordered reference listings behind Pinned and Workspaces.

import { isForeignNode, type Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { systemNodes } from "../graph/system-nodes.ts";
import type { Writer } from "../operations/writer.ts";
import { readDocId, type DocId } from "../store/doc-id.ts";
import { linkedWorkspaces } from "../store/facts.ts";
import { deleteLaterListings, deleteListings, insertListing, listingEntries, moveListing } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";
import { readReference, referenceTarget, type NodeReference } from "../store/reference.ts";

export type NavigationList = "pinned" | "sidebarAreas";

export function readNavigation(graph: Graph, list: NavigationList): NodeReference[] {
  const workspace = readDocId(graph.store.doc)!;
  return [...new Set(listingEntries(graph.store, graph.system[list]))].map((id) => readReference(workspace, id));
}

export function pin(writer: Writer, target: NodeReference): void {
  const { graph } = writer;
  const workspace = readDocId(graph.store.doc)!;
  if (target.workspace !== workspace || canNavigateTo(graph, target.node)) {
    add(writer, "pinned", target, 0);
  }
}

export function unpin(writer: Writer, target: NodeReference): void {
  remove(writer, "pinned", target);
}

export function addWorkspaceArea(writer: Writer, workspace: DocId): void {
  add(writer, "sidebarAreas", { workspace, node: systemNodes(workspace).home });
}

export function removeWorkspaceArea(writer: Writer, workspace: DocId): void {
  if (workspace !== readDocId(writer.graph.store.doc)) {
    remove(writer, "sidebarAreas", { workspace, node: systemNodes(workspace).home });
  }
}

export function reorderNavigation(writer: Writer, list: NavigationList, target: NodeReference, position: number): void {
  if (!Number.isInteger(position) || position < 0) {
    throw new RangeError("A navigation position must be a nonnegative integer");
  }
  const { store, system } = writer.graph;
  const parent = system[list];
  const key = referenceTarget(readDocId(store.doc)!, target);
  const entries = listingEntries(store, parent);
  const unique = [...new Set(entries)];
  const from = unique.indexOf(key);
  if (from < 0 || from === Math.min(position, unique.length - 1)) {
    return;
  }
  const without = entries.filter((entry) => entry !== key);
  unique.splice(from, 1);
  const next = unique[position];
  deleteLaterListings(store, parent, key);
  moveListing(store, parent, entries.indexOf(key), next === undefined ? without.length : without.indexOf(next));
}

export function canNavigateTo(graph: Graph, node: NodeId): boolean {
  const { root, pins, pinned, sidebarAreas, trash } = graph.system;
  return (
    !isForeignNode(graph, node) &&
    ![root, pins, pinned, sidebarAreas, trash].includes(node) &&
    isPresent(graph, node) &&
    !isInTrash(graph, node) &&
    !isHomepageContainer(graph, node)
  );
}

export function readLinkedWorkspaces(graph: Graph): DocId[] {
  return linkedWorkspaces.read(graph.store, graph.system.root);
}

export function linkWorkspace(writer: Writer, workspace: DocId): boolean {
  const { graph } = writer;
  const self = readDocId(graph.store.doc);
  if (workspace === self || readLinkedWorkspaces(graph).includes(workspace)) {
    return false;
  }
  writer.touch(graph.system.root);
  linkedWorkspaces.add(graph.store, graph.system.root, workspace, writer.command);
  return true;
}

export function unlinkWorkspace(writer: Writer, workspace: DocId): boolean {
  const { graph } = writer;
  if (!readLinkedWorkspaces(graph).includes(workspace)) {
    return false;
  }
  writer.touch(graph.system.root);
  linkedWorkspaces.remove(graph.store, graph.system.root, workspace);
  return true;
}

function add(writer: Writer, list: NavigationList, target: NodeReference, index?: number): void {
  const { store, system } = writer.graph;
  const parent = system[list];
  const key = referenceTarget(readDocId(store.doc)!, target);
  const entries = listingEntries(store, parent);
  if (!entries.includes(key)) {
    insertListing(store, parent, key, index);
  }
}

function remove(writer: Writer, list: NavigationList, target: NodeReference): void {
  const { store, system } = writer.graph;
  const key = referenceTarget(readDocId(store.doc)!, target);
  deleteListings(store, system[list], key);
}
