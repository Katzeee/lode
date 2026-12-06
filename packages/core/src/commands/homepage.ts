// Purpose: Adds, reorders, and removes ordered Supertag homepage entries (owned search tabs, owned note tabs, and external node references).

import { nameString, writableName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { homepageContainerOf, homepageEntries, isHomepageContainer } from "../graph/homepage.ts";
import { lists, occurrences } from "../graph/occurrences.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { deleteMe } from "../operations/delete.ts";
import { ensureHomepageContainer } from "../operations/homepage.ts";
import { listUnder } from "../operations/listing.ts";
import { moveChildTo } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isSupertagAt } from "../projection/tag-reads.ts";
import type { SearchQuery } from "../search/query.ts";
import { defaultSearchId, isGenerationOf } from "../store/derived-id.ts";
import { readDocId } from "../store/doc-id.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import type { NodeViewConfig, ViewType } from "../views/view.ts";
import { nodeForWrite } from "./address.ts";

export type AddSupertagSearchTabOptions = {
  readonly name?: string;
  readonly query?: SearchQuery;
  readonly viewType?: ViewType;
};

function canEditSupertagHomepage(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  const tag = storedNode(resolved);
  return (
    isPresent(graph, tag) &&
    isSupertagAt(graph, resolved) &&
    !isInTrash(graph, tag) &&
    !isSystemNode(graph.system, tag) &&
    !isNavigationContainer(graph.system, tag) &&
    (!isProjected(resolved) || showsProjectedRow(graph, resolved))
  );
}

/**
 * Resolves and, for a live projected supertag, materializes it into the instance (copying its full
 * homepage entries, order, views, and owned/reference semantics) before editing its homepage.
 */
function supertagForHomepageWrite(writer: Writer, address: NodeAddress): NodeId | undefined {
  const { graph } = writer;
  return canEditSupertagHomepage(graph, address) ? nodeForWrite(writer, resolveAddress(graph, address)) : undefined;
}

/** Adds an owned live search tab to `supertag`'s homepage, defaulting to matching `supertag` itself. */
export function addSupertagSearchTab(
  writer: Writer,
  supertag: NodeAddress,
  options: AddSupertagSearchTabOptions = {},
): NodeId | undefined {
  const { graph } = writer;
  const workspace = readDocId(graph.store.doc);
  if (workspace === undefined) {
    return undefined;
  }
  const tag = supertagForHomepageWrite(writer, supertag);
  if (tag === undefined) {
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
  const tag = supertagForHomepageWrite(writer, supertag);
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
  const resolved = resolveAddress(graph, supertag);
  if (
    !canEditSupertagHomepage(graph, resolved) ||
    target === storedNode(resolved) ||
    target === graph.system.root ||
    !isPresent(graph, target) ||
    isInTrash(graph, target) ||
    isSystemNode(graph.system, target) ||
    isNavigationContainer(graph.system, target) ||
    isHomepageContainer(graph, target)
  ) {
    return false;
  }
  if (!isProjected(resolved)) {
    const existing = homepageContainerOf(graph, resolved);
    if (existing !== undefined && lists(graph, existing, target)) {
      return false;
    }
  }
  const tag = supertagForHomepageWrite(writer, resolved);
  if (tag === undefined || target === tag) {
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
  const resolved = resolveAddress(graph, supertag);
  if (isProjected(resolved) || !canEditSupertagHomepage(graph, resolved)) {
    return false;
  }
  const container = homepageContainerOf(graph, resolved);
  if (container === undefined || !homepageEntries(graph, resolved).some((entry) => entry.node === tabNode)) {
    return false;
  }
  const defaultBase = defaultSearchId(resolved);
  const targets = isGenerationOf(defaultBase, tabNode)
    ? occurrences(graph, container)
        .filter((entry) => isGenerationOf(defaultBase, entry.node))
        .map((entry) => entry.node)
    : [tabNode];
  for (const target of targets) {
    deleteMe(writer, target, container);
  }
  return !homepageEntries(graph, resolved).some((entry) => entry.node === tabNode);
}

/** Reorders an existing tab within `supertag`'s homepage entries. */
export function reorderSupertagTab(writer: Writer, supertag: NodeAddress, tabNode: NodeId, position: number): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, supertag);
  if (isProjected(resolved) || !canEditSupertagHomepage(graph, resolved)) {
    return false;
  }
  const container = homepageContainerOf(graph, resolved);
  const visible = homepageEntries(graph, resolved);
  if (
    container === undefined ||
    !Number.isInteger(position) ||
    position < 0 ||
    !visible.some((e) => e.node === tabNode)
  ) {
    return false;
  }
  const othersVisible = visible.filter((entry) => entry.node !== tabNode);
  const afterTarget = othersVisible[position]?.node;
  const rawOthers = occurrences(graph, container).filter((entry) => entry.node !== tabNode);
  const rawPosition =
    afterTarget === undefined ? rawOthers.length : rawOthers.findIndex((entry) => entry.node === afterTarget);
  return moveChildTo(writer, tabNode, container, container, rawPosition < 0 ? rawOthers.length : rawPosition);
}
