// Purpose: Reads and writes the real, ordered reference listings behind Pinned and Workspaces.

import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import { systemNodes } from "../graph/system-nodes.ts";
import type { Writer } from "../operations/writer.ts";
import { readDocId, type DocId } from "../store/doc-id.ts";
import { addUniqueListing, deleteListings, readUniqueListing, reorderUniqueListing } from "../store/listings.ts";
import { readReference, referenceTarget, type NodeReference } from "../store/reference.ts";

export type NavigationList = "pinned" | "sidebarAreas";

export function readNavigation(graph: Graph, list: NavigationList): NodeReference[] {
  const workspace = readDocId(graph.store.doc)!;
  return readUniqueListing(graph.store, graph.system[list]).map((id) => readReference(workspace, id));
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
  const key = referenceTarget(readDocId(store.doc)!, target);
  reorderUniqueListing(store, system[list], key, position);
}

function add(writer: Writer, list: NavigationList, target: NodeReference, index?: number): void {
  const { store, system } = writer.graph;
  addUniqueListing(store, system[list], referenceTarget(readDocId(store.doc)!, target), index);
}

function remove(writer: Writer, list: NavigationList, target: NodeReference): void {
  const { store, system } = writer.graph;
  deleteListings(store, system[list], referenceTarget(readDocId(store.doc)!, target));
}
