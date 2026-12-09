// Purpose: Resolves effective generic node views (personal > shared > implicit) and applies view filters and sorting to any node's items.

import { doneAtRead, isDoneRead } from "../done/reads.ts";
import { nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { matchesSupertag, readLiveSearch, type SearchOptions } from "../search/reads.ts";
import { creation, personalView, real, sharedView, tableFieldDefaults } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import type { TableFieldDefaultRecord } from "../store/table-field-defaults.ts";
import {
  IMPLICIT_NODE_VIEW,
  normalizeNodeViewConfig,
  type EffectiveNodeView,
  type NodeViewConfig,
  type ViewFilter,
  type ViewSort,
} from "./view.ts";

export type ViewItem = {
  readonly node: NodeId;
  readonly address: NodeAddress;
  readonly link: "original" | "reference";
  readonly source: "child" | "search";
  readonly createdAt: number;
  readonly name: string;
};

export type NodeViewItems = {
  readonly view: EffectiveNodeView;
  readonly items: readonly ViewItem[];
  readonly isSearch?: boolean;
  readonly primarySupertag?: NodeId;
};

/** The shared default view stored on `node`, if any. */
export function sharedViewRead(graph: Graph, node: NodeId): NodeViewConfig | undefined {
  if (!isPresent(graph, node)) {
    return undefined;
  }
  const edited = sharedView.read(graph.store, node);
  if (edited !== undefined) {
    return edited === null ? undefined : normalizeNodeViewConfig(edited);
  }
  const base = real.read(graph.store, node) ? undefined : creation.sharedView.read(graph.store, node);
  return base === undefined ? undefined : normalizeNodeViewConfig(base);
}

/** The personal view override for `accountId` on `node`, if any. */
export function personalViewRead(graph: Graph, node: NodeId, accountId: string): NodeViewConfig | undefined {
  if (!isPresent(graph, node)) {
    return undefined;
  }
  const stored = personalView.read(graph.store, node, accountId);
  return stored === undefined || stored === null ? undefined : normalizeNodeViewConfig(stored);
}

/** Every active personal view override stored across accounts on `node`. */
export function allPersonalViewsRead(graph: Graph, node: NodeId): NodeViewConfig[] {
  return isPresent(graph, node)
    ? personalView.readAll(graph.store, node).map((view) => normalizeNodeViewConfig(view))
    : [];
}

/** The host's live adopted Table field default entries (with stable entry ids and Lamport order). */
export function tableFieldDefaultEntriesRead(graph: Graph, node: NodeId): TableFieldDefaultRecord[] {
  return isPresent(graph, node) ? tableFieldDefaults.readEntries(graph.store, node) : [];
}

/** The host's deduplicated adopted ordered Table field definition IDs. */
export function tableFieldDefaultsRead(graph: Graph, node: NodeId): NodeId[] {
  return isPresent(graph, node) ? tableFieldDefaults.read(graph.store, node) : [];
}

/**
 * Resolves the effective view on any node with precedence `personal > shared > implicit`
 * (matching the reference system's `userOrDefaultView`). Reading at original, reference, zoomed
 * page, or tab addresses resolves the same stored target node so view identity stays unified.
 */
export function readNodeView(graph: Graph, address: NodeAddress, accountId?: string): EffectiveNodeView {
  const node = storedNode(resolveAddress(graph, address));
  const shared = sharedViewRead(graph, node);
  const personal = accountId === undefined ? undefined : personalViewRead(graph, node, accountId);
  if (personal !== undefined) {
    return {
      node,
      config: personal,
      source: "personal",
      hasPersonalOverride: true,
      hasSharedDefault: shared !== undefined,
    };
  }
  if (shared !== undefined) {
    return {
      node,
      config: shared,
      source: "shared",
      hasPersonalOverride: false,
      hasSharedDefault: true,
    };
  }
  return {
    node,
    config: IMPLICIT_NODE_VIEW,
    source: "implicit",
    hasPersonalOverride: false,
    hasSharedDefault: false,
  };
}

/**
 * Reads the items a node displays under its effective view: real outline children plus (for search
 * nodes) deduplicated live search matches, filtered and sorted by the resolved view config.
 */
export function readViewItems(
  graph: Graph,
  address: NodeAddress,
  accountId?: string,
  options?: SearchOptions,
): NodeViewItems {
  const resolved = resolveAddress(graph, address);
  const view = readNodeView(graph, resolved, accountId);
  const childItems: ViewItem[] = outlineLines(graph, resolved).map((line) => {
    const id = storedNode(resolveAddress(graph, line.node));
    return {
      node: id,
      address: line.node,
      link: line.link,
      source: "child",
      createdAt: graph.store.ownership.createdAt(id) ?? 0,
      name: nameString(graph, id),
    };
  });

  const rawItems: ViewItem[] = [...childItems];
  const isSearch = kindAt(graph, resolved) === "search";
  let primarySupertag: NodeId | undefined;
  if (isSearch) {
    const search = readLiveSearch(graph, resolved, options);
    primarySupertag = search?.primarySupertag;
    const seen = new Set(childItems.map((item) => item.node));
    for (const match of search?.matches ?? []) {
      if (seen.has(match.node)) {
        continue;
      }
      seen.add(match.node);
      rawItems.push({
        node: match.node,
        address: match.node,
        // Under a search node, derived matches are references to originals owned elsewhere (matching `qS`).
        link: "reference",
        source: "search",
        createdAt: match.createdAt,
        name: nameString(graph, match.node),
      });
    }
  }

  const filtered =
    view.config.filters.length === 0
      ? rawItems
      : rawItems.filter((item) => view.config.filters.every((filter) => matchesFilter(graph, item, filter)));

  const sorted =
    view.config.sort.length === 0
      ? filtered
      : [...filtered].sort((a, b) => compareItems(graph, a, b, view.config.sort));

  return isSearch ? { view, items: sorted, isSearch: true, primarySupertag } : { view, items: sorted };
}

/**
 * Returns `parent`'s real listed children ordered by `sorts` using the same comparator as
 * `readViewItems`, for writing back unfiltered shared default view sorts to stored listing order.
 */
export function sortedListedChildren(graph: Graph, parent: NodeId, sorts: readonly ViewSort[]): NodeId[] {
  const listed = listedNodes(graph, parent);
  if (listed.length <= 1 || sorts.length === 0) {
    return listed;
  }
  const items: ViewItem[] = listed.map((id) => ({
    node: id,
    address: id,
    link: ownerOf(graph, id) === parent ? "original" : "reference",
    source: "child",
    createdAt: graph.store.ownership.createdAt(id) ?? 0,
    name: nameString(graph, id),
  }));
  return items.sort((a, b) => compareItems(graph, a, b, sorts)).map((item) => item.node);
}

function matchesFilter(graph: Graph, item: ViewItem, filter: ViewFilter): boolean {
  switch (filter.type) {
    case "supertag":
      return matchesSupertag(graph, item.node, filter.tag);
    case "text": {
      const needle = filter.query.trim().toLowerCase();
      return needle === "" || item.name.toLowerCase().includes(needle);
    }
    case "done":
      return isDoneRead(graph, item.node) === filter.done;
    case "field": {
      const value = fieldValueText(graph, item.address, filter.field);
      return value !== undefined && value.toLowerCase().includes(filter.value.trim().toLowerCase());
    }
  }
}

function compareItems(graph: Graph, a: ViewItem, b: ViewItem, sorts: readonly ViewSort[]): number {
  for (const sort of sorts) {
    const dir = sort.direction === "asc" ? 1 : -1;
    let cmp = 0;
    switch (sort.field.type) {
      case "createdAt":
        cmp = a.createdAt - b.createdAt;
        break;
      case "name":
        cmp = a.name.localeCompare(b.name);
        break;
      case "done":
        cmp = Number(isDoneRead(graph, a.node)) - Number(isDoneRead(graph, b.node));
        break;
      case "doneAt":
        cmp = (doneAtRead(graph, a.node) ?? 0) - (doneAtRead(graph, b.node) ?? 0);
        break;
      case "field": {
        const va = fieldValueText(graph, a.address, sort.field.field) ?? "";
        const vb = fieldValueText(graph, b.address, sort.field.field) ?? "";
        cmp = va.localeCompare(vb);
        break;
      }
    }
    if (cmp !== 0) {
      return cmp * dir;
    }
  }
  // Preserve current occurrence order (and pre-sorted search match order) when all sort keys tie, matching `dg → fg`.
  return 0;
}

function fieldValueText(graph: Graph, host: NodeAddress, field: NodeId): string | undefined {
  for (const line of outlineLines(graph, host)) {
    const child = resolveAddress(graph, line.node);
    if (!isTupleAt(graph, child)) {
      continue;
    }
    const def = definitionAt(graph, child);
    if (def === undefined || storedNode(def) !== field) {
      continue;
    }
    const values = childrenOf(graph, child)
      .map((v) => nameString(graph, storedNode(resolveAddress(graph, v.node))))
      .filter((text) => text !== "");
    return values.join(", ");
  }
  return undefined;
}
