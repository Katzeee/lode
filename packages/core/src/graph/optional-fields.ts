// Purpose: Identifies a supertag definition's optional-fields container and reads own, inherited, and available optional fields.

import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "./presence.ts";
import { isSystemNode } from "./system-nodes.ts";
import { isTupleType } from "./tuples.ts";
import type { Graph } from "./graph.ts";
import { listedNodes } from "./occurrences.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { definitionAt, isTupleAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { optionalFieldsId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { allTemplatesChildFirst } from "../tags/sources.ts";
import { isSupertag } from "../tags/roles.ts";

/** One live optional field tuple contributed by a supertag or one of its ancestors. */
export type OptionalFieldEntry = {
  readonly tuple: NodeId;
  readonly field: NodeId;
  readonly sourceTag: NodeId;
  readonly inherited: boolean;
};

/** True when `node` is the internal ordered optional-fields container owned by its supertag definition. */
export function isOptionalFieldsContainer(graph: Graph, node: NodeId): boolean {
  const owner = ownerOf(graph, node);
  return owner !== undefined && node === optionalFieldsId(owner);
}

/** True when `node` is an optional-fields container or owned anywhere inside one (e.g. an optional tuple or default value). */
export function isInsideOptionalFieldsContainer(graph: Graph, node: NodeId): boolean {
  const visited = new Set<NodeId>();
  let current: NodeId | undefined = node;
  while (current !== undefined && !visited.has(current)) {
    if (isOptionalFieldsContainer(graph, current)) {
      return true;
    }
    visited.add(current);
    current = ownerOf(graph, current);
  }
  return false;
}

/** The live optional-fields container of `tag`, if present and owned by `tag`. */
export function optionalFieldsContainerOf(graph: Graph, tag: NodeId): NodeId | undefined {
  const container = optionalFieldsId(tag);
  return isPresent(graph, tag) && isPresent(graph, container) && ownerOf(graph, container) === tag
    ? container
    : undefined;
}

function isUsableOptionalFieldDefinition(graph: Graph, field: NodeId): boolean {
  return (
    graph.store.has(field) && isPresent(graph, field) && !isInTrash(graph, field) && !isSystemNode(graph.system, field)
  );
}

/**
 * Live optional field tuples owned directly by `tag`'s optional-fields container, deduplicated by
 * field definition id (first occurrence wins so concurrent additions of the same field converge).
 */
export function ownOptionalFieldEntries(graph: Graph, tag: NodeId): OptionalFieldEntry[] {
  const container = optionalFieldsContainerOf(graph, tag);
  if (container === undefined) {
    return [];
  }
  const seen = new Set<NodeId>();
  const entries: OptionalFieldEntry[] = [];
  for (const child of listedNodes(graph, container)) {
    if (!isPresent(graph, child) || isInTrash(graph, child) || !isTupleType(graph, child)) {
      continue;
    }
    const field = tupleDefinitionRead(graph, child);
    if (field === undefined || seen.has(field) || !isUsableOptionalFieldDefinition(graph, field)) {
      continue;
    }
    seen.add(field);
    entries.push({ tuple: child, field, sourceTag: tag, inherited: false });
  }
  return entries;
}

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
      if (seen.has(entry.field)) {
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
  return readSupertagOptionalFields(graph, resolved).filter((entry) => !existing.has(entry.field));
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
    if (!seen.has(defId) && isUsableOptionalFieldDefinition(graph, defId)) {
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
  return fields;
}
