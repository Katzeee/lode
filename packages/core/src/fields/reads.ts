// Purpose: Reads field configuration, tuple layout, resolved option candidates, and field usage statistics.

import { hasName } from "../graph/content.ts";
import { fieldOptionsContainerOf, fieldOptionSourcesContainerOf } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isInsideOptionalFieldsContainer, ownOptionalFieldEntries } from "../graph/optional-fields.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { compareIds } from "../graph/relations.ts";
import { isInsideSearchExpression, isSearchNode } from "../graph/search-expression.ts";
import { canNavigateTo, isInsideSettings } from "../graph/navigation.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isSearchCandidate, matchesSupertag, readLiveSearch } from "../search/reads.ts";
import {
  creation,
  fieldAutocollect,
  fieldAutoInit,
  fieldCardinality,
  fieldDataType,
  fieldHide,
  fieldMaxValue,
  fieldMinValue,
  fieldRequired,
  fieldSourceSupertag,
  real,
  tupleVertical,
} from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import { DEFAULT_FIELD_CONFIG, type FieldConfig, type FieldUsage } from "./types.ts";

/** Reads the effective CRDT-native field configuration of a field definition node. */
export function readFieldConfig(graph: Graph, address: NodeAddress): FieldConfig {
  const id = storedNode(resolveAddress(graph, address));
  if (!isPresent(graph, id)) {
    return DEFAULT_FIELD_CONFIG;
  }
  const { store } = graph;
  const fromCreation = !real.read(store, id);
  const rawSource = fieldSourceSupertag.read(store, id);
  const sourceSupertag =
    rawSource !== undefined
      ? (rawSource ?? undefined)
      : fromCreation
        ? creation.fieldSourceSupertag.read(store, id)
        : undefined;
  const rawMin = fieldMinValue.read(store, id);
  const minValue =
    rawMin !== undefined ? (rawMin ?? undefined) : fromCreation ? creation.fieldMinValue.read(store, id) : undefined;
  const rawMax = fieldMaxValue.read(store, id);
  const maxValue =
    rawMax !== undefined ? (rawMax ?? undefined) : fromCreation ? creation.fieldMaxValue.read(store, id) : undefined;

  return {
    dataType:
      fieldDataType.read(store, id) ??
      (fromCreation ? creation.fieldDataType.read(store, id) : undefined) ??
      DEFAULT_FIELD_CONFIG.dataType,
    cardinality:
      fieldCardinality.read(store, id) ??
      (fromCreation ? creation.fieldCardinality.read(store, id) : undefined) ??
      DEFAULT_FIELD_CONFIG.cardinality,
    required:
      fieldRequired.read(store, id) ??
      (fromCreation ? creation.fieldRequired.read(store, id) : undefined) ??
      DEFAULT_FIELD_CONFIG.required,
    hideField:
      fieldHide.read(store, id) ??
      (fromCreation ? creation.fieldHide.read(store, id) : undefined) ??
      DEFAULT_FIELD_CONFIG.hideField,
    autocollect:
      fieldAutocollect.read(store, id) ??
      (fromCreation ? creation.fieldAutocollect.read(store, id) : undefined) ??
      DEFAULT_FIELD_CONFIG.autocollect,
    sourceSupertag,
    minValue,
    maxValue,
    autoInit:
      fieldAutoInit.read(store, id) ??
      (fromCreation ? creation.fieldAutoInit.read(store, id) : undefined) ??
      DEFAULT_FIELD_CONFIG.autoInit,
  };
}

/** Whether a tuple renders vertically as a regular outline tree (`true`) or horizontally (`false`, default). */
export function isTupleVertical(graph: Graph, address: NodeAddress): boolean {
  const id = storedNode(resolveAddress(graph, address));
  if (!isPresent(graph, id)) {
    return false;
  }
  const { store } = graph;
  const edited = tupleVertical.read(store, id);
  return edited ?? (!real.read(store, id) && creation.tupleVertical.read(store, id) === true);
}

/**
 * Resolves candidate option nodes for a field definition, matching the reference system:
 * - `checkbox`: `[system.no, system.yes]`
 * - `options`: pre-determined options + option sources (node children & live-search matches) + auto-collected values
 * - `instance`: live non-trashed instances of `sourceSupertag` (including descendant supertags)
 */
export function readFieldOptions(
  graph: Graph,
  fieldAddress: NodeAddress | undefined,
  effectiveConfig?: FieldConfig,
): NodeId[] {
  const field = fieldAddress === undefined ? undefined : storedNode(resolveAddress(graph, fieldAddress));
  if (field !== undefined && (!isPresent(graph, field) || isInTrash(graph, field))) {
    return [];
  }
  const config = effectiveConfig ?? (field === undefined ? DEFAULT_FIELD_CONFIG : readFieldConfig(graph, field));
  if (config.dataType === "checkbox") {
    return [graph.system.no, graph.system.yes];
  }
  if (config.dataType === "instance") {
    return readInstanceFieldOptions(graph, config.sourceSupertag);
  }
  if (config.dataType !== "options" || field === undefined) {
    return [];
  }

  const seen = new Set<NodeId>();
  const result: NodeId[] = [];
  const pushOption = (candidate: NodeId) => {
    if (
      seen.has(candidate) ||
      !isPresent(graph, candidate) ||
      isInTrash(graph, candidate) ||
      candidate === graph.system.emptyValue
    ) {
      return;
    }
    const isField = isTupleType(graph, candidate) && tupleDefinitionRead(graph, candidate) !== undefined;
    if (!isField && !hasName(graph, candidate) && (templates(graph, candidate)?.length ?? 0) === 0) {
      return;
    }
    seen.add(candidate);
    result.push(candidate);
  };

  const optionsContainer = fieldOptionsContainerOf(graph, field);
  if (optionsContainer !== undefined) {
    for (const option of listedNodes(graph, optionsContainer)) {
      pushOption(option);
    }
  }

  const sourcesContainer = fieldOptionSourcesContainerOf(graph, field);
  if (sourcesContainer !== undefined) {
    for (const source of listedNodes(graph, sourcesContainer)) {
      if (!isPresent(graph, source) || isInTrash(graph, source)) {
        continue;
      }
      if (isSearchNode(graph, source)) {
        const searchResult = readLiveSearch(graph, source);
        for (const match of searchResult?.matches ?? []) {
          pushOption(match.node);
        }
      } else {
        for (const child of listedNodes(graph, source)) {
          pushOption(child);
        }
      }
    }
  }

  if (config.autocollect) {
    for (const collected of readAutoCollectedFieldValues(graph, field)) {
      pushOption(collected);
    }
  }

  return result;
}

/** Reads live values auto-collected from tuples using `fieldAddress` across the workspace. */
export function readAutoCollectedFieldValues(graph: Graph, fieldAddress: NodeAddress): NodeId[] {
  const field = storedNode(resolveAddress(graph, fieldAddress));
  if (!isPresent(graph, field) || isInTrash(graph, field)) {
    return [];
  }
  const seen = new Set<NodeId>();
  const collected: NodeId[] = [];
  for (const node of graph.store.ownership.ids()) {
    if (
      !isPresent(graph, node) ||
      isInTrash(graph, node) ||
      !isTupleType(graph, node) ||
      tupleDefinitionRead(graph, node) !== field ||
      isInsideOptionalFieldsContainer(graph, node) ||
      isInsideSearchExpression(graph, node) ||
      isInsideSettings(graph, node)
    ) {
      continue;
    }
    const tupleOwner = ownerOf(graph, node);
    if (tupleOwner !== undefined && isSupertag(graph, tupleOwner)) {
      continue;
    }
    for (const value of listedNodes(graph, node)) {
      if (
        seen.has(value) ||
        !isPresent(graph, value) ||
        isInTrash(graph, value) ||
        isSystemNode(graph.system, value) ||
        !hasName(graph, value)
      ) {
        continue;
      }
      seen.add(value);
      collected.push(value);
    }
  }
  collected.sort(compareIds);
  return collected;
}

function readInstanceFieldOptions(graph: Graph, sourceSupertag: NodeId | undefined): NodeId[] {
  if (sourceSupertag === undefined || !isSupertag(graph, sourceSupertag) || isInTrash(graph, sourceSupertag)) {
    return [];
  }
  const result: NodeId[] = [];
  if (sourceSupertag === graph.system.supertag) {
    for (const node of graph.store.ownership.ids()) {
      if (!isSystemNode(graph.system, node) && canNavigateTo(graph, node) && isSupertag(graph, node)) {
        result.push(node);
      }
    }
    result.sort(compareIds);
    return result;
  }
  for (const node of graph.store.ownership.ids()) {
    if (isSearchCandidate(graph, node) && matchesSupertag(graph, node, sourceSupertag)) {
      result.push(node);
    }
  }
  result.sort(compareIds);
  return result;
}

/** Counts live nodes/tuples using `fieldAddress` and lists live supertags referencing it ("Used in"). */
export function readFieldUsage(graph: Graph, fieldAddress: NodeAddress): FieldUsage {
  const field = storedNode(resolveAddress(graph, fieldAddress));
  if (!isPresent(graph, field) || isInTrash(graph, field)) {
    return { tupleCount: 0, nodeCount: 0, supertags: [] };
  }

  let tupleCount = 0;
  const hostNodes = new Set<NodeId>();
  const supertags = new Set<NodeId>();

  for (const node of graph.store.ownership.ids()) {
    if (!isPresent(graph, node) || isInTrash(graph, node)) {
      continue;
    }
    if (isSupertag(graph, node) && !isSystemNode(graph.system, node)) {
      const hasTemplateTuple = listedNodes(graph, node).some(
        (child) =>
          isPresent(graph, child) &&
          !isInTrash(graph, child) &&
          isTupleType(graph, child) &&
          tupleDefinitionRead(graph, child) === field,
      );
      const hasOptional = ownOptionalFieldEntries(graph, node).some((entry) => entry.field === field);
      if (hasTemplateTuple || hasOptional) {
        supertags.add(node);
      }
      continue;
    }
    if (
      !isTupleType(graph, node) ||
      tupleDefinitionRead(graph, node) !== field ||
      isInsideOptionalFieldsContainer(graph, node) ||
      isInsideSearchExpression(graph, node) ||
      isInsideSettings(graph, node)
    ) {
      continue;
    }
    const owner = ownerOf(graph, node);
    if (owner === undefined || isInTrash(graph, owner) || isSupertag(graph, owner)) {
      continue;
    }
    tupleCount++;
    hostNodes.add(owner);
  }

  return {
    tupleCount,
    nodeCount: hostNodes.size,
    supertags: [...supertags].sort(compareIds),
  };
}
