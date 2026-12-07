// Purpose: Resolves effective generic node views (personal > shared > implicit) and applies view filters and sorting to any node's items.

import { nameString } from "../graph/content.ts";
import { graphOf, type Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { matchesSupertag, readLiveSearchInScope, type SearchOptions, type SearchScope } from "../search/reads.ts";
import { readDocId, type DocId } from "../store/doc-id.ts";
import { creation, personalView, real, sharedView, tableFieldDefaults } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import type { NodeReference } from "../store/reference.ts";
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
  readonly target: NodeReference;
  readonly address: NodeAddress;
  readonly link: "original" | "reference";
  readonly source: "child" | "search";
  readonly createdAt: number;
  readonly name: string;
};

export type NodeViewItems = {
  readonly view: EffectiveNodeView;
  readonly items: readonly ViewItem[];
};

/** The shared default view stored on `node`, if any. */
export function sharedViewRead(graph: Graph, node: NodeId): NodeViewConfig | undefined {
  const target = graphOf(graph, node);
  if (!isPresent(target, node)) {
    return undefined;
  }
  const edited = sharedView.read(target.store, node);
  if (edited !== undefined) {
    return edited === null ? undefined : normalizeNodeViewConfig(edited);
  }
  const base = real.read(target.store, node) ? undefined : creation.sharedView.read(target.store, node);
  return base === undefined ? undefined : normalizeNodeViewConfig(base);
}

/** The personal view override for `accountId` on `node`, if any. */
export function personalViewRead(graph: Graph, node: NodeId, accountId: string): NodeViewConfig | undefined {
  const target = graphOf(graph, node);
  if (!isPresent(target, node)) {
    return undefined;
  }
  const stored = personalView.read(target.store, node, accountId);
  return stored === undefined || stored === null ? undefined : normalizeNodeViewConfig(stored);
}

/** The host's live adopted Table field default entries (with stable entry ids and Lamport order). */
export function tableFieldDefaultEntriesRead(graph: Graph, node: NodeId): TableFieldDefaultRecord[] {
  const target = graphOf(graph, node);
  return isPresent(target, node) ? tableFieldDefaults.readEntries(target.store, node) : [];
}

/** The host's deduplicated adopted ordered Table field definition IDs. */
export function tableFieldDefaultsRead(graph: Graph, node: NodeId): NodeId[] {
  const target = graphOf(graph, node);
  return isPresent(target, node) ? tableFieldDefaults.read(target.store, node) : [];
}

/**
 * Reads the effective view of any target node (original, reference, zoomed page, or tab target):
 * personal override for `accountId` > shared default > implicit Outline.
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

/** Evaluates any node's visible items (real children plus derived search hits) with its effective view filters and sort. */
export function readViewItems(
  graph: Graph,
  workspace: DocId,
  address: NodeAddress,
  accountId?: string,
  options?: SearchOptions,
): NodeViewItems {
  const scope: SearchScope = {
    graphs: new Map([[workspace, graph]]),
    allowedWorkspaces: new Set([workspace]),
  };
  return readViewItemsInScope(scope, workspace, address, accountId, options);
}

export function readViewItemsInScope(
  scope: SearchScope,
  workspace: DocId,
  address: NodeAddress,
  accountId?: string,
  options?: SearchOptions,
): NodeViewItems {
  const hostGraph = scope.graphs.get(workspace);
  if (hostGraph === undefined) {
    return {
      view: {
        node: storedNode(address),
        config: IMPLICIT_NODE_VIEW,
        source: "implicit",
        hasPersonalOverride: false,
        hasSharedDefault: false,
      },
      items: [],
    };
  }
  const resolved = resolveAddress(hostGraph, address);
  const view = readNodeView(hostGraph, resolved, accountId);
  const childItems: ViewItem[] = outlineLines(hostGraph, resolved).map((line) => {
    const id = storedNode(resolveAddress(hostGraph, line.node));
    return {
      target: { workspace, node: id },
      address: line.node,
      link: line.link,
      source: "child",
      createdAt: hostGraph.store.ownership.createdAt(id) ?? 0,
      name: nameString(hostGraph, id),
    };
  });

  const rawItems: ViewItem[] = [...childItems];
  if (kindAt(hostGraph, resolved) === "search") {
    const seen = new Set(childItems.map((item) => `${item.target.workspace}:${item.target.node}`));
    for (const match of readLiveSearchInScope(scope, workspace, resolved, options)?.matches ?? []) {
      const key = `${match.target.workspace}:${match.target.node}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const itemGraph = scope.graphs.get(match.target.workspace);
      rawItems.push({
        target: match.target,
        address: match.target.node,
        // Under a search node, derived matches are references to originals owned elsewhere (matching `qS`).
        link: "reference",
        source: "search",
        createdAt: match.createdAt,
        name: itemGraph === undefined ? "" : nameString(itemGraph, match.target.node),
      });
    }
  }

  const filtered =
    view.config.filters.length === 0
      ? rawItems
      : rawItems.filter((item) => view.config.filters.every((filter) => matchesFilter(scope, item, filter)));

  const sorted =
    view.config.sort.length === 0
      ? filtered
      : [...filtered].sort((a, b) => compareItems(scope, a, b, view.config.sort));

  return { view, items: sorted };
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
  const workspace = readDocId(graph.store.doc);
  if (workspace === undefined) {
    return listed;
  }
  const scope: SearchScope = {
    graphs: new Map([[workspace, graph]]),
    allowedWorkspaces: new Set([workspace]),
  };
  const items: ViewItem[] = listed.map((id) => ({
    target: { workspace, node: id },
    address: id,
    link: ownerOf(graph, id) === parent ? "original" : "reference",
    source: "child",
    createdAt: graph.store.ownership.createdAt(id) ?? 0,
    name: nameString(graph, id),
  }));
  return items.sort((a, b) => compareItems(scope, a, b, sorts)).map((item) => item.target.node);
}

function matchesFilter(scope: SearchScope, item: ViewItem, filter: ViewFilter): boolean {
  const graph = scope.graphs.get(item.target.workspace);
  if (graph === undefined) {
    return false;
  }
  switch (filter.type) {
    case "supertag":
      return matchesSupertag(scope, item.target.workspace, graph, item.target.node, filter.tag);
    case "text": {
      const needle = filter.query.trim().toLowerCase();
      return needle === "" || item.name.toLowerCase().includes(needle);
    }
    case "field": {
      const value = fieldValueText(graph, item.address, filter.field);
      return value !== undefined && value.toLowerCase().includes(filter.value.trim().toLowerCase());
    }
  }
}

function compareItems(scope: SearchScope, a: ViewItem, b: ViewItem, sorts: readonly ViewSort[]): number {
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
      case "field": {
        const ga = scope.graphs.get(a.target.workspace);
        const gb = scope.graphs.get(b.target.workspace);
        const va = ga === undefined ? "" : (fieldValueText(ga, a.address, sort.field.field) ?? "");
        const vb = gb === undefined ? "" : (fieldValueText(gb, b.address, sort.field.field) ?? "");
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
