// Purpose: Reads inherited optional fields, available optional fields, and candidate fields across template projections.

import type { Graph } from "../graph/graph.ts";
import { ownOptionalFieldEntries, type OptionalFieldEntry } from "../graph/optional-fields.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { fieldNursery } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { isLiveFieldDefinition, isSupertag } from "../tags/roles.ts";
import { allTemplatesChildFirst } from "../tags/sources.ts";
import { storedNode, type NodeAddress } from "./address.ts";
import { outlineLines } from "./outline.ts";
import { definitionAt, isTupleAt } from "./readers.ts";
import { resolveAddress } from "./resolve.ts";

/** Ad-hoc fields registered via `becomeTuple` stay surfaced as candidate fields for 24h (reference `uge = 86400`). */
const FIELD_NURSERY_WINDOW_MS = 86_400 * 1000;

/**
 * Own optional fields of `address` followed by inherited optional fields from its supertag
 * inheritance chain (`allTemplates`), deduplicated by field definition id (own entries win).
 */
export function readSupertagOptionalFields(graph: Graph, address: NodeAddress): OptionalFieldEntry[] {
  const host = storedNode(resolveAddress(graph, address));
  if (!isPresent(graph, host) || isInTrash(graph, host)) {
    return [];
  }
  const seen = new Set<NodeId>();
  const result: OptionalFieldEntry[] = [];
  const collect = (tag: NodeId, inherited: boolean): void => {
    for (const entry of ownOptionalFieldEntries(graph, tag)) {
      if (seen.has(entry.field) || !isLiveFieldDefinition(graph, entry.field)) {
        continue;
      }
      seen.add(entry.field);
      result.push(inherited ? { ...entry, inherited: true } : entry);
    }
  };
  collect(host, false);
  for (const templateTag of allTemplatesChildFirst(graph, host)) {
    if (!isSystemNode(graph.system, templateTag) && isSupertag(graph, templateTag) && !isInTrash(graph, templateTag)) {
      collect(templateTag, true);
    }
  }
  return result;
}

/**
 * Optional fields available to insert onto `address`: all own/inherited optional fields excluding
 * fields already present on `address` (either as own tuples or projected from regular templates).
 */
export function readAvailableOptionalFields(graph: Graph, address: NodeAddress): OptionalFieldEntry[] {
  const resolved = resolveAddress(graph, address);
  const host = storedNode(resolved);
  if (!isPresent(graph, host) || isInTrash(graph, host)) {
    return [];
  }
  const candidates = readSupertagOptionalFields(graph, resolved);
  if (candidates.length === 0) {
    return [];
  }
  const existing = new Set<NodeId>();
  for (const line of outlineLines(graph, resolved)) {
    const entry = resolveAddress(graph, line.node);
    if (!isTupleAt(graph, entry)) {
      continue;
    }
    const def = definitionAt(graph, entry);
    if (def !== undefined) {
      existing.add(storedNode(def));
    }
  }
  return candidates.filter((entry) => !existing.has(entry.field));
}

/**
 * All usable candidate field definitions for `address` (regular template/instance overlay fields
 * followed by optional fields), for Table column pickers and Done-state mapping field selectors.
 */
export function readCandidateFields(graph: Graph, address: NodeAddress): NodeId[] {
  const resolved = resolveAddress(graph, address);
  const host = storedNode(resolved);
  if (!isPresent(graph, host) || isInTrash(graph, host)) {
    return [];
  }
  const seen = new Set<NodeId>();
  const fields: NodeId[] = [];
  for (const line of outlineLines(graph, resolved)) {
    const entry = resolveAddress(graph, line.node);
    if (!isTupleAt(graph, entry)) {
      continue;
    }
    const def = definitionAt(graph, entry);
    if (def === undefined) {
      continue;
    }
    const defId = storedNode(def);
    if (!seen.has(defId) && isLiveFieldDefinition(graph, defId)) {
      seen.add(defId);
      fields.push(defId);
    }
  }
  for (const entry of readSupertagOptionalFields(graph, resolved)) {
    if (!seen.has(entry.field)) {
      seen.add(entry.field);
      fields.push(entry.field);
    }
  }
  const now = Date.now();
  const collectNursery = (tag: NodeId): void => {
    for (const entry of fieldNursery.readEntries(graph.store, tag)) {
      const createdAt = entry.createdAt ?? graph.store.ownership.createdAt(entry.field);
      if (createdAt !== undefined && now - createdAt >= FIELD_NURSERY_WINDOW_MS) {
        continue;
      }
      if (!seen.has(entry.field) && isLiveFieldDefinition(graph, entry.field)) {
        seen.add(entry.field);
        fields.push(entry.field);
      }
    }
  };
  collectNursery(host);
  for (const templateTag of allTemplatesChildFirst(graph, host)) {
    if (!isSystemNode(graph.system, templateTag) && isSupertag(graph, templateTag) && !isInTrash(graph, templateTag)) {
      collectNursery(templateTag);
    }
  }
  return fields;
}
