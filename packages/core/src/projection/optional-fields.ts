// Purpose: Reads inherited optional fields, available optional fields, and candidate fields across template projections.

import type { Graph } from "../graph/graph.ts";
import { ownOptionalFieldEntries, type OptionalFieldEntry } from "../graph/optional-fields.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { fieldNursery } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { isLiveFieldDefinition } from "../tags/roles.ts";
import { overrideSupertags } from "../tags/sources.ts";
import { storedNode, type NodeAddress } from "./address.ts";
import { outlineLines, presentFieldDefinitions } from "./outline.ts";
import { definitionAt, isTupleAt, nameKey } from "./readers.ts";
import { resolveAddress } from "./resolve.ts";

/** Ad-hoc fields registered via `becomeTuple` stay surfaced as candidate fields for 24h (reference `uge = 86400`). */
const FIELD_NURSERY_WINDOW_MS = 86_400 * 1000;

/**
 * Own live optional fields declared directly on `address`'s optional-fields container, deduplicated
 * by field definition id without walking ancestor supertags.
 */
export function readOwnSupertagOptionalFields(graph: Graph, address: NodeAddress): OptionalFieldEntry[] {
  const host = storedNode(resolveAddress(graph, address));
  return !isPresent(graph, host) || isInTrash(graph, host)
    ? []
    : ownOptionalFieldEntries(graph, host).filter((entry) => isLiveFieldDefinition(graph, entry.field));
}

/**
 * Own optional fields of `address` followed by inherited optional fields from its supertag
 * inheritance chain in `overrideSupertags` order, deduplicated by field definition id.
 *
 * Intentional difference from the reference system (defect fix): the reference `getSuggestionsOfKind`
 * iterates `allTemplates` forward (ancestors before child/later supertags), contradicting template
 * override order (`allTemplateNodes`) and field attribution (`Vf` / `Gje`) and causing a child
 * supertag's optional-field override to be silently shadowed by its parent on instances. Lode walks
 * `overrideSupertags` so child and later supertags override parent and earlier ones consistently.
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
  for (const templateTag of overrideSupertags(graph, host)) {
    collect(templateTag, true);
  }
  return result;
}

/**
 * Looks up a specific optional field declaration by `field` id when `address` does not already hold
 * that field id, without applying UI suggestion name deduplication (used by explicit-ID callers
 * such as `insertOptionalField`, `ensureFieldTuple`, and `readTableCellTuple`).
 */
export function findInsertableOptionalField(
  graph: Graph,
  address: NodeAddress,
  field: NodeId,
): OptionalFieldEntry | undefined {
  const resolved = resolveAddress(graph, address);
  const host = storedNode(resolved);
  return !isPresent(graph, host) || isInTrash(graph, host) || presentFieldDefinitions(graph, resolved).ids.has(field)
    ? undefined
    : readSupertagOptionalFields(graph, resolved).find((entry) => entry.field === field);
}

/**
 * Optional fields available to insert onto `address`: named own/inherited optional fields excluding
 * fields already present on `address` (own tuples or projected templates), deduplicated by lowercased
 * field name (matching the reference system's `getSuggestionsOfKind` and `a_` filter).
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
  const { ids: existingIds, lowerNames: seenNames } = presentFieldDefinitions(graph, resolved);
  const available: OptionalFieldEntry[] = [];
  for (const entry of candidates) {
    if (existingIds.has(entry.field)) {
      continue;
    }
    const lower = nameKey(graph, entry.field).toLowerCase();
    if (lower === "" || seenNames.has(lower)) {
      continue;
    }
    seenNames.add(lower);
    available.push(entry);
  }
  return available;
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
  for (const templateTag of overrideSupertags(graph, host)) {
    collectNursery(templateTag);
  }
  return fields;
}
