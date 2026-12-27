// Purpose: Configures field definitions, manages field option containers, and publishes local field definitions to Schema.

import { readFieldConfig } from "../fields/reads.ts";
import {
  FIELD_AUTO_INITS,
  FIELD_CARDINALITIES,
  FIELD_DATA_TYPES,
  FIELD_HIDE_RULES,
  type FieldConfigPatch,
} from "../fields/types.ts";
import { writableName } from "../graph/content.ts";
import {
  fieldOptionsContainerOf,
  fieldOptionSourcesContainerOf,
  isFieldConfigContainer,
} from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { lists } from "../graph/occurrences.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isSearchExpressionContainer } from "../graph/search-expression.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { deleteMe } from "../operations/delete.ts";
import { ensureFieldOptionsContainer, ensureFieldOptionSourcesContainer } from "../operations/fields.ts";
import { listUnder, unlistFrom } from "../operations/listing.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt } from "../projection/tag-reads.ts";
import {
  fieldAutocollect,
  fieldAutoInit,
  fieldCardinality,
  fieldDataType,
  fieldHide,
  fieldMaxValue,
  fieldMinValue,
  fieldRequired,
  fieldSourceSupertag,
} from "../store/facts.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { nodeForWrite } from "./address.ts";
import { publish } from "./ownership.ts";

function canEditFieldDefinition(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  const id = storedNode(resolved);
  return (
    isPresent(graph, id) &&
    !isInTrash(graph, id) &&
    !isSystemNode(graph.system, id) &&
    !isNavigationContainer(graph.system, id) &&
    isFieldDefinitionAt(graph, resolved) &&
    (!isProjected(resolved) || showsProjectedRow(graph, resolved))
  );
}

function isValidFieldConfigPatch(graph: Graph, patch: FieldConfigPatch): boolean {
  if (patch.dataType !== undefined && !(FIELD_DATA_TYPES as readonly string[]).includes(patch.dataType)) {
    return false;
  }
  if (patch.cardinality !== undefined && !(FIELD_CARDINALITIES as readonly string[]).includes(patch.cardinality)) {
    return false;
  }
  if (patch.hideField !== undefined && !(FIELD_HIDE_RULES as readonly string[]).includes(patch.hideField)) {
    return false;
  }
  if (patch.autoInit !== undefined && !(FIELD_AUTO_INITS as readonly string[]).includes(patch.autoInit)) {
    return false;
  }
  if (patch.sourceSupertag !== undefined && patch.sourceSupertag !== null) {
    if (
      !graph.store.has(patch.sourceSupertag) ||
      !isPresent(graph, patch.sourceSupertag) ||
      isInTrash(graph, patch.sourceSupertag) ||
      isSystemNode(graph.system, patch.sourceSupertag) ||
      !isSupertag(graph, patch.sourceSupertag)
    ) {
      return false;
    }
  }
  if (patch.minValue !== undefined && patch.minValue !== null && !Number.isFinite(patch.minValue)) {
    return false;
  }
  if (patch.maxValue !== undefined && patch.maxValue !== null && !Number.isFinite(patch.maxValue)) {
    return false;
  }
  return true;
}

/**
 * Creates a standalone published field definition owned and listed last by `Schema`, optionally
 * applying `configPatch` in the same Undo step. Refuses before allocating if `configPatch` is invalid.
 */
export function createFieldDefinition(
  writer: Writer,
  name: string,
  configPatch?: FieldConfigPatch,
): NodeId | undefined {
  const { graph } = writer;
  if (configPatch !== undefined && !isValidFieldConfigPatch(graph, configPatch)) {
    return undefined;
  }
  const field = newNodeId();
  writer.create([
    {
      id: field,
      parent: graph.system.schema,
      listed: true,
      tags: [
        {
          entryId: `${writer.command}:${graph.store.nextCommandSequence(writer.command)}`,
          tag: graph.system.fieldDefinition,
          order: 0,
        },
      ],
    },
  ]);
  if (name !== "") {
    writableName(graph, field).insert(0, name);
  }
  if (configPatch !== undefined) {
    configureField(writer, field, configPatch);
  }
  return field;
}

/**
 * Updates one or more configuration properties on a field definition in a single Undo step.
 * Each setting writes its own independent CRDT causal register so concurrent edits to different
 * settings merge cleanly without clobbering. Returns `false` when refused or a semantic no-op.
 */
export function configureField(writer: Writer, fieldAddress: NodeAddress, patch: FieldConfigPatch): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, fieldAddress);
  if (!canEditFieldDefinition(graph, resolved) || !isValidFieldConfigPatch(graph, patch)) {
    return false;
  }

  const current = readFieldConfig(graph, resolved);
  const nextSource = patch.sourceSupertag === null ? undefined : (patch.sourceSupertag ?? current.sourceSupertag);
  const nextMin = patch.minValue === null ? undefined : (patch.minValue ?? current.minValue);
  const nextMax = patch.maxValue === null ? undefined : (patch.maxValue ?? current.maxValue);

  const changesDataType = patch.dataType !== undefined && patch.dataType !== current.dataType;
  const changesCardinality = patch.cardinality !== undefined && patch.cardinality !== current.cardinality;
  const changesRequired = patch.required !== undefined && patch.required !== current.required;
  const changesHide = patch.hideField !== undefined && patch.hideField !== current.hideField;
  const changesAutocollect = patch.autocollect !== undefined && patch.autocollect !== current.autocollect;
  const changesSource = patch.sourceSupertag !== undefined && nextSource !== current.sourceSupertag;
  const changesMin = patch.minValue !== undefined && nextMin !== current.minValue;
  const changesMax = patch.maxValue !== undefined && nextMax !== current.maxValue;
  const changesAutoInit = patch.autoInit !== undefined && patch.autoInit !== current.autoInit;

  if (
    !changesDataType &&
    !changesCardinality &&
    !changesRequired &&
    !changesHide &&
    !changesAutocollect &&
    !changesSource &&
    !changesMin &&
    !changesMax &&
    !changesAutoInit
  ) {
    return false;
  }

  const field = nodeForWrite(writer, resolved);
  if (field === undefined) {
    return false;
  }
  const { store } = graph;
  const { command } = writer;
  writer.touch(field);
  if (changesDataType && patch.dataType !== undefined) {
    fieldDataType.write(store, field, command, patch.dataType);
  }
  if (changesCardinality && patch.cardinality !== undefined) {
    fieldCardinality.write(store, field, command, patch.cardinality);
  }
  if (changesRequired && patch.required !== undefined) {
    fieldRequired.write(store, field, command, patch.required);
  }
  if (changesHide && patch.hideField !== undefined) {
    fieldHide.write(store, field, command, patch.hideField);
  }
  if (changesAutocollect && patch.autocollect !== undefined) {
    fieldAutocollect.write(store, field, command, patch.autocollect);
  }
  if (changesSource) {
    fieldSourceSupertag.write(store, field, command, patch.sourceSupertag ?? null);
  }
  if (changesMin) {
    fieldMinValue.write(store, field, command, patch.minValue ?? null);
  }
  if (changesMax) {
    fieldMaxValue.write(store, field, command, patch.maxValue ?? null);
  }
  if (changesAutoInit && patch.autoInit !== undefined) {
    fieldAutoInit.write(store, field, command, patch.autoInit);
  }
  return true;
}

/** Creates a real option node inside `field`'s derived pre-determined options container (`fieldOptionsId`). */
export function addFieldOption(writer: Writer, fieldAddress: NodeAddress, name: string): NodeId | undefined {
  const { graph } = writer;
  const resolved = resolveAddress(graph, fieldAddress);
  if (!canEditFieldDefinition(graph, resolved)) {
    return undefined;
  }
  const field = nodeForWrite(writer, resolved);
  if (field === undefined) {
    return undefined;
  }
  const container = ensureFieldOptionsContainer(writer, field);
  const option = newNodeId();
  writer.create([{ id: option, parent: container, listed: true }]);
  if (name !== "") {
    writableName(graph, option).insert(0, name);
  }
  return option;
}

/** Removes an option node from `field`'s derived pre-determined options container. */
export function removeFieldOption(writer: Writer, fieldAddress: NodeAddress, option: NodeId): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, fieldAddress);
  if (!canEditFieldDefinition(graph, resolved)) {
    return false;
  }
  const field = nodeForWrite(writer, resolved);
  if (field === undefined) {
    return false;
  }
  const container = fieldOptionsContainerOf(graph, field);
  if (container === undefined || !lists(graph, container, option)) {
    return false;
  }
  deleteMe(writer, option, container);
  return !lists(graph, container, option);
}

/** Adds a reference to a node or live search into `field`'s derived dynamic option-sources container. */
export function addFieldOptionSource(writer: Writer, fieldAddress: NodeAddress, source: NodeId): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, fieldAddress);
  if (
    !canEditFieldDefinition(graph, resolved) ||
    !graph.store.has(source) ||
    !isPresent(graph, source) ||
    isInTrash(graph, source) ||
    isSystemNode(graph.system, source) ||
    isNavigationContainer(graph.system, source) ||
    isHomepageContainer(graph, source) ||
    isOptionalFieldsContainer(graph, source) ||
    isFieldConfigContainer(graph, source) ||
    isSearchExpressionContainer(graph, source) ||
    source === storedNode(resolved)
  ) {
    return false;
  }
  const field = nodeForWrite(writer, resolved);
  if (field === undefined || field === source) {
    return false;
  }
  const container = ensureFieldOptionSourcesContainer(writer, field);
  if (lists(graph, container, source)) {
    return false;
  }
  listUnder(writer, source, container);
  return lists(graph, container, source);
}

/** Removes a dynamic option source reference from `field`'s option-sources container without trashing the source. */
export function removeFieldOptionSource(writer: Writer, fieldAddress: NodeAddress, source: NodeId): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, fieldAddress);
  if (!canEditFieldDefinition(graph, resolved)) {
    return false;
  }
  const field = nodeForWrite(writer, resolved);
  if (field === undefined) {
    return false;
  }
  const container = fieldOptionSourcesContainerOf(graph, field);
  if (container === undefined || !lists(graph, container, source)) {
    return false;
  }
  unlistFrom(writer, source, container);
  return !lists(graph, container, source);
}

/**
 * Publishes a local field definition to `Schema` ("Make discoverable") so it can be reused across
 * the workspace while every existing tuple keeps naming the same definition identity.
 */
export function makeFieldDiscoverable(writer: Writer, fieldAddress: NodeAddress): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, fieldAddress);
  return canEditFieldDefinition(graph, resolved) ? publish(writer, resolved) : false;
}
