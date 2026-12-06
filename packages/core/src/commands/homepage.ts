// Purpose: Adds, reorders, and removes ordered Supertag homepage entries (owned search tabs, owned note tabs, and external node references).

import { nameString, writableName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { homepageContainerOf, isHomepageContainer } from "../graph/homepage.ts";
import { lists } from "../graph/occurrences.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { deleteMe } from "../operations/delete.ts";
import { ensureHomepageContainer } from "../operations/homepage.ts";
import { listUnder } from "../operations/listing.ts";
import { moveChildTo } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import type { SearchQuery } from "../search/query.ts";
import { readDocId } from "../store/doc-id.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import type { NodeViewConfig, ViewType } from "../views/view.ts";

export type AddSupertagSearchTabOptions = {
  readonly name?: string;
  readonly query?: SearchQuery;
  readonly viewType?: ViewType;
};

function editableSupertag(graph: Graph, address: NodeAddress): NodeId | undefined {
  const tag = storedNode(resolveAddress(graph, address));
  return isPresent(graph, tag) &&
    isSupertag(graph, tag) &&
    !isInTrash(graph, tag) &&
    !isSystemNode(graph.system, tag) &&
    !isNavigationContainer(graph.system, tag)
    ? tag
    : undefined;
}

/** Adds an owned live search tab to `supertag`'s homepage, defaulting to matching `supertag` itself. */
export function addSupertagSearchTab(
  writer: Writer,
  supertag: NodeAddress,
  options: AddSupertagSearchTabOptions = {},
): NodeId | undefined {
  const { graph } = writer;
  const tag = editableSupertag(graph, supertag);
  const workspace = readDocId(graph.store.doc);
  if (tag === undefined || workspace === undefined) {
    return undefined;
  }
  const container = ensureHomepageContainer(writer, tag);
  const viewType = options.viewType ?? "table";
  const query: SearchQuery = options.query ?? { type: "supertag", tag: { workspace, node: tag } };
  const view: NodeViewConfig = { viewType, columns: [], filters: [], sort: [] };
  const tab = newNodeId();
  const label = options.name ?? `${nameString(graph, tag) || "Supertag"} ${viewType}`;
  writer.create([
    {
      id: tab,
      parent: container,
      listed: true,
      kind: "search",
      searchQuery: query,
      sharedView: view,
    },
  ]);
  if (label !== "") {
    writableName(graph, tab).insert(0, label);
  }
  return tab;
}

/** Adds an owned ordinary note/documentation tab to `supertag`'s homepage. */
export function addSupertagNoteTab(writer: Writer, supertag: NodeAddress, name = ""): NodeId | undefined {
  const { graph } = writer;
  const tag = editableSupertag(graph, supertag);
  if (tag === undefined) {
    return undefined;
  }
  const container = ensureHomepageContainer(writer, tag);
  const tab = newNodeId();
  writer.create([{ id: tab, parent: container, listed: true }]);
  if (name !== "") {
    writableName(graph, tab).insert(0, name);
  }
  return tab;
}

/** Adds a reference to an existing node as a tab on `supertag`'s homepage without taking ownership. */
export function addSupertagReferenceTab(writer: Writer, supertag: NodeAddress, target: NodeId): boolean {
  const { graph } = writer;
  const tag = editableSupertag(graph, supertag);
  if (
    tag === undefined ||
    target === tag ||
    target === graph.system.root ||
    !isPresent(graph, target) ||
    isInTrash(graph, target) ||
    isSystemNode(graph.system, target) ||
    isNavigationContainer(graph.system, target) ||
    isHomepageContainer(graph, target)
  ) {
    return false;
  }
  const container = ensureHomepageContainer(writer, tag);
  if (lists(graph, container, target)) {
    return false;
  }
  listUnder(writer, target, container);
  return lists(graph, container, target);
}

/**
 * Removes a tab from `supertag`'s homepage via standard occurrence deletion: an owned search/note tab
 * moves to Trash, while a referenced node only loses its homepage entry and stays intact at its owner.
 */
export function removeSupertagTab(writer: Writer, supertag: NodeAddress, tabNode: NodeId): boolean {
  const { graph } = writer;
  const tag = editableSupertag(graph, supertag);
  const container = tag === undefined ? undefined : homepageContainerOf(graph, tag);
  if (container === undefined || !lists(graph, container, tabNode)) {
    return false;
  }
  deleteMe(writer, tabNode, container);
  return !lists(graph, container, tabNode);
}

/** Reorders an existing tab within `supertag`'s homepage entries. */
export function reorderSupertagTab(writer: Writer, supertag: NodeAddress, tabNode: NodeId, position: number): boolean {
  const { graph } = writer;
  const tag = editableSupertag(graph, supertag);
  const container = tag === undefined ? undefined : homepageContainerOf(graph, tag);
  return container !== undefined && Number.isInteger(position) && position >= 0 && lists(graph, container, tabNode)
    ? moveChildTo(writer, tabNode, container, container, position)
    : false;
}
