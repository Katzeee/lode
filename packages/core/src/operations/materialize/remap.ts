// Purpose: Projects and materializes node references inside search queries and shared view configs during template copying.

import type { Graph } from "../../graph/graph.ts";
import { isProjected, type NodeAddress, type Projected } from "../../projection/address.ts";
import { contextOf } from "../../projection/proxy.ts";
import { throughBoundary } from "../../projection/readers.ts";
import type { SearchQuery } from "../../search/query.ts";
import { readDocId, type DocId } from "../../store/doc-id.ts";
import type { NodeId } from "../../store/node-id.ts";
import type { NodeViewConfig, ViewFilter, ViewSort, ViewSortField, ViewType } from "../../views/view.ts";

export type ProjectedTarget = { readonly workspace: DocId; readonly node: NodeAddress };

export type ProjectedSearchQuery =
  | { readonly type: "empty" }
  | { readonly type: "supertag"; readonly tag: ProjectedTarget }
  | { readonly type: "childOf"; readonly parent: ProjectedTarget | "context" }
  | { readonly type: "ownedBy"; readonly owner: ProjectedTarget | "context" }
  | { readonly type: "and"; readonly clauses: readonly ProjectedSearchQuery[] };

type ProjectedViewSortField =
  { readonly type: "createdAt" } | { readonly type: "name" } | { readonly type: "field"; readonly field: NodeAddress };

type ProjectedViewSort = { readonly field: ProjectedViewSortField; readonly direction: "asc" | "desc" };

type ProjectedViewFilter =
  | { readonly type: "supertag"; readonly tag: ProjectedTarget }
  | { readonly type: "text"; readonly query: string }
  | { readonly type: "field"; readonly field: NodeAddress; readonly value: string };

export type ProjectedViewConfig = {
  readonly viewType: ViewType;
  readonly columns?: readonly NodeAddress[];
  readonly filters: readonly ProjectedViewFilter[];
  readonly sort: readonly ProjectedViewSort[];
};

function projectLocal(graph: Graph, address: Projected, node: NodeId, collected: NodeAddress[]): NodeAddress {
  const mapped = throughBoundary(graph, contextOf(address), node);
  if (isProjected(mapped)) {
    collected.push(mapped);
  }
  return mapped;
}

function projectTarget(
  graph: Graph,
  address: Projected,
  target: { readonly workspace: DocId; readonly node: NodeId },
  collected: NodeAddress[],
): ProjectedTarget {
  const localDoc = readDocId(graph.store.doc);
  return target.workspace === localDoc
    ? { workspace: target.workspace, node: projectLocal(graph, address, target.node, collected) }
    : target;
}

export function projectQuery(
  graph: Graph,
  address: Projected,
  query: SearchQuery,
  collected: NodeAddress[],
): ProjectedSearchQuery {
  switch (query.type) {
    case "empty":
      return query;
    case "supertag":
      return { type: "supertag", tag: projectTarget(graph, address, query.tag, collected) };
    case "childOf":
      return {
        type: "childOf",
        parent: query.parent === "context" ? "context" : projectTarget(graph, address, query.parent, collected),
      };
    case "ownedBy":
      return {
        type: "ownedBy",
        owner: query.owner === "context" ? "context" : projectTarget(graph, address, query.owner, collected),
      };
    case "and":
      return { type: "and", clauses: query.clauses.map((clause) => projectQuery(graph, address, clause, collected)) };
  }
}

export function materializeQuery(query: ProjectedSearchQuery, idOf: (address: NodeAddress) => NodeId): SearchQuery {
  switch (query.type) {
    case "empty":
      return query;
    case "supertag":
      return { type: "supertag", tag: { workspace: query.tag.workspace, node: idOf(query.tag.node) } };
    case "childOf":
      return {
        type: "childOf",
        parent:
          query.parent === "context" ? "context" : { workspace: query.parent.workspace, node: idOf(query.parent.node) },
      };
    case "ownedBy":
      return {
        type: "ownedBy",
        owner:
          query.owner === "context" ? "context" : { workspace: query.owner.workspace, node: idOf(query.owner.node) },
      };
    case "and":
      return { type: "and", clauses: query.clauses.map((clause) => materializeQuery(clause, idOf)) };
  }
}

export function projectViewConfig(
  graph: Graph,
  address: Projected,
  view: NodeViewConfig,
  collected: NodeAddress[],
): ProjectedViewConfig {
  return {
    viewType: view.viewType,
    ...(view.columns !== undefined
      ? { columns: view.columns.map((column) => projectLocal(graph, address, column, collected)) }
      : {}),
    filters: view.filters.map((filter): ProjectedViewFilter => {
      switch (filter.type) {
        case "supertag":
          return { type: "supertag", tag: projectTarget(graph, address, filter.tag, collected) };
        case "field":
          return { type: "field", field: projectLocal(graph, address, filter.field, collected), value: filter.value };
        case "text":
          return filter;
      }
    }),
    sort: view.sort.map((item): ProjectedViewSort => ({
      direction: item.direction,
      field:
        item.field.type === "field"
          ? { type: "field", field: projectLocal(graph, address, item.field.field, collected) }
          : item.field,
    })),
  };
}

export function materializeViewConfig(
  view: ProjectedViewConfig,
  idOf: (address: NodeAddress) => NodeId,
): NodeViewConfig {
  return {
    viewType: view.viewType,
    ...(view.columns !== undefined ? { columns: view.columns.map((column) => idOf(column)) } : {}),
    filters: view.filters.map((filter): ViewFilter => {
      switch (filter.type) {
        case "supertag":
          return { type: "supertag", tag: { workspace: filter.tag.workspace, node: idOf(filter.tag.node) } };
        case "field":
          return { type: "field", field: idOf(filter.field), value: filter.value };
        case "text":
          return filter;
      }
    }),
    sort: view.sort.map((item): ViewSort => {
      const field: ViewSortField =
        item.field.type === "field" ? { type: "field", field: idOf(item.field.field) } : item.field;
      return { direction: item.direction, field };
    }),
  };
}
