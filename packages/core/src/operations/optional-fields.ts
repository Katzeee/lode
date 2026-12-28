// Purpose: Creates and maintains a supertag's optional-fields container, computes field-zone positions, and checks live field references.

import { ownClearDoneStateMapping, ownDoneStateMapping } from "../done/reads.ts";
import type { DoneMappingRule } from "../done/types.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import type { OptionalFieldEntry } from "../graph/optional-fields.ts";
import { isInTrash, isPresent, tupleDefinitionRead } from "../graph/presence.ts";
import { referrers } from "../graph/referrers.ts";
import { isTupleType } from "../graph/tuples.ts";
import { isProjected } from "../projection/address.ts";
import { project } from "../projection/proxy.ts";
import { optionalFieldsId } from "../store/derived-id.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { allPersonalViewsRead, sharedViewRead, tableFieldDefaultsRead } from "../views/reads.ts";
import type { NodeViewConfig } from "../views/view.ts";
import { ensureDerivedContainer } from "./derived.ts";
import { applyFieldAutoInit } from "./fields.ts";
import { Copier } from "./materialize/copier.ts";
import { moveChildTo } from "./owner.ts";
import type { Writer } from "./writer.ts";

/** Ensures the supertag definition has its derived, unlisted optional-fields container. */
export function ensureOptionalFieldsContainer(writer: Writer, tag: NodeId): NodeId {
  return ensureDerivedContainer(writer, tag, optionalFieldsId(tag));
}

/**
 * Insertion index for a newly added field tuple on `host`: right after any leading field tuples and
 * before the first non-tuple child (matching the reference system's field-zone placement).
 */
export function fieldZoneIndex(writer: Writer, host: NodeId): number {
  const children = listedNodes(writer.graph, host);
  const firstNonTuple = children.findIndex((child) => !isTupleType(writer.graph, child));
  return firstNonTuple === -1 ? children.length : firstNonTuple;
}

/**
 * Materializes an optional field tuple onto `host` in its field zone, copying any defaults,
 * ensuring at least one value slot, and applying any configured `autoInit` rule.
 */
export function materializeOptionalField(
  writer: Writer,
  host: NodeId,
  entry: OptionalFieldEntry,
  todayIso?: string,
): NodeId | undefined {
  const { graph } = writer;
  const projected = project(graph, { instance: host, root: entry.tuple, mode: "template" }, entry.tuple);
  if (!isProjected(projected)) {
    return undefined;
  }
  const position = fieldZoneIndex(writer, host);
  const copier = new Copier(writer);
  copier.copyRoot(projected, host);
  const copy = copier.resolve(projected);
  if (isProjected(copy)) {
    return undefined;
  }
  const listed = listedNodes(graph, host);
  const currentIndex = listed.indexOf(copy);
  if (currentIndex >= 0 && currentIndex !== position) {
    moveChildTo(writer, copy, host, host, position);
  }
  if (listedNodes(graph, copy).length === 0) {
    writer.create([{ id: newNodeId(), parent: copy, listed: true }]);
  }
  applyFieldAutoInit(writer, copy, entry.field, todayIso);
  return copy;
}

function mappingReferencesField(graph: Graph, rules: readonly DoneMappingRule[] | undefined, field: NodeId): boolean {
  return rules === undefined
    ? false
    : rules.some(
        (rule) =>
          rule.field === field ||
          (rule.action === "setValues" && rule.values.some((value) => graph.store.ownership.ownsOrIs(field, value))),
      );
}

function viewConfigReferencesField(view: NodeViewConfig, field: NodeId): boolean {
  return (
    (view.columns?.includes(field) ?? false) ||
    view.filters.some((filter) => filter.type === "field" && filter.field === field) ||
    view.sort.some((item) => item.field.type === "field" && item.field.field === field)
  );
}

function viewReferencesField(graph: Graph, node: NodeId, field: NodeId): boolean {
  if (tableFieldDefaultsRead(graph, node).includes(field)) {
    return true;
  }
  const shared = sharedViewRead(graph, node);
  return (
    (shared !== undefined && viewConfigReferencesField(shared, field)) ||
    allPersonalViewsRead(graph, node).some((view) => viewConfigReferencesField(view, field))
  );
}

/**
 * Whether `field` (or any option owned under it) is referenced outside `excludingTuples`: by
 * listings/inline mentions, live tuples, done-state mappings, shared/personal views, or table field defaults.
 */
export function isFieldUsedElsewhere(graph: Graph, field: NodeId, excludingTuples: ReadonlySet<NodeId>): boolean {
  if (referrers(graph, field).length > 0) {
    return true;
  }
  for (const id of graph.store.ownership.ids()) {
    if (excludingTuples.has(id) || !isPresent(graph, id) || isInTrash(graph, id)) {
      continue;
    }
    if (
      tupleDefinitionRead(graph, id) === field ||
      mappingReferencesField(graph, ownDoneStateMapping(graph, id), field) ||
      mappingReferencesField(graph, ownClearDoneStateMapping(graph, id), field) ||
      viewReferencesField(graph, id, field)
    ) {
      return true;
    }
  }
  return false;
}
