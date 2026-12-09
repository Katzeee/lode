// Purpose: Projects and materializes node references inside shared view configs and done mappings during template copying.

import type { DoneMappingRule } from "../../done/types.ts";
import type { Graph } from "../../graph/graph.ts";
import { isProjected, type NodeAddress, type Projected } from "../../projection/address.ts";
import { contextOf } from "../../projection/proxy.ts";
import { throughBoundary } from "../../projection/readers.ts";
import type { NodeId } from "../../store/node-id.ts";
import type { NodeViewConfig, ViewFilter, ViewSort, ViewSortField, ViewType } from "../../views/view.ts";

type ProjectedViewSortField =
  | { readonly type: "createdAt" }
  | { readonly type: "name" }
  | { readonly type: "done" }
  | { readonly type: "doneAt" }
  | { readonly type: "field"; readonly field: NodeAddress };

type ProjectedViewSort = { readonly field: ProjectedViewSortField; readonly direction: "asc" | "desc" };

type ProjectedViewFilter =
  | { readonly type: "supertag"; readonly tag: NodeAddress }
  | { readonly type: "text"; readonly query: string }
  | { readonly type: "done"; readonly done: boolean }
  | { readonly type: "field"; readonly field: NodeAddress; readonly value: string };

export type ProjectedDoneMappingRule =
  | { readonly field: NodeAddress; readonly action: "setValues"; readonly values: readonly NodeAddress[] }
  | { readonly field: NodeAddress; readonly action: "clear" };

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
          return { type: "supertag", tag: projectLocal(graph, address, filter.tag, collected) };
        case "field":
          return { type: "field", field: projectLocal(graph, address, filter.field, collected), value: filter.value };
        case "text":
        case "done":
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
          return { type: "supertag", tag: idOf(filter.tag) };
        case "field":
          return { type: "field", field: idOf(filter.field), value: filter.value };
        case "text":
        case "done":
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

export function projectDoneMappingRules(
  graph: Graph,
  address: Projected,
  rules: readonly DoneMappingRule[],
  collected: NodeAddress[],
): ProjectedDoneMappingRule[] {
  return rules.map((rule): ProjectedDoneMappingRule =>
    rule.action === "clear"
      ? { field: projectLocal(graph, address, rule.field, collected), action: "clear" }
      : {
          field: projectLocal(graph, address, rule.field, collected),
          action: "setValues",
          values: rule.values.map((value) => projectLocal(graph, address, value, collected)),
        },
  );
}

export function materializeDoneMappingRules(
  rules: readonly ProjectedDoneMappingRule[],
  idOf: (address: NodeAddress) => NodeId,
): DoneMappingRule[] {
  return rules.map((rule): DoneMappingRule =>
    rule.action === "clear"
      ? { field: idOf(rule.field), action: "clear" }
      : { field: idOf(rule.field), action: "setValues", values: rule.values.map((value) => idOf(value)) },
  );
}
