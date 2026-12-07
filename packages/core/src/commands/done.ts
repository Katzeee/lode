// Purpose: Toggles node checkbox display, completion state, 3-state cycling, and bidirectional done-state field mappings.

import {
  effectiveClearDoneStateMapping,
  effectiveDoneStateMapping,
  effectiveShowCheckbox,
  inheritedShowCheckbox,
  ownClearDoneStateMapping,
  ownDoneRecord,
  ownDoneStateMapping,
  ownShowCheckbox,
} from "../done/reads.ts";
import { applyDoneMapping } from "../done/sync.ts";
import {
  normalizeDoneMappingRules,
  sameDoneMappingRules,
  type DoneMappingConfig,
  type DoneMappingRule,
} from "../done/types.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isInsideOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash, isPresent } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { clearDoneStateMapping, doneState, doneStateMapping, showCheckbox } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { isUsableNewLocalField } from "../views/validate.ts";
import { nodeForWrite } from "./address.ts";

function canEditDoneConfigAt(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  const node = storedNode(resolved);
  return (
    isPresent(graph, node) &&
    !isInTrash(graph, node) &&
    !isSystemNode(graph.system, node) &&
    !isNavigationContainer(graph.system, node) &&
    !isHomepageContainer(graph, node) &&
    !isInsideOptionalFieldsContainer(graph, node) &&
    (!isProjected(resolved) || showsProjectedRow(graph, resolved))
  );
}

function canEditDoneStateAt(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  return canEditDoneConfigAt(graph, resolved) && !isTupleType(graph, storedNode(resolved));
}

function isUsableRuleValue(graph: Graph, value: NodeId): boolean {
  return (
    graph.store.has(value) &&
    isPresent(graph, value) &&
    !isInTrash(graph, value) &&
    !isSystemNode(graph.system, value) &&
    !isNavigationContainer(graph.system, value) &&
    !isHomepageContainer(graph, value) &&
    !isInsideOptionalFieldsContainer(graph, value)
  );
}

function acceptsDoneMappingRules(graph: Graph, rules: readonly DoneMappingRule[]): boolean {
  return rules.every((rule) => {
    if (!isUsableNewLocalField(graph, rule.field)) {
      return false;
    }
    return rule.action === "clear"
      ? true
      : rule.values.length > 0 && rule.values.every((value) => isUsableRuleValue(graph, value));
  });
}

/** Sets or clears a node's own checkbox display setting (`null` clears to inherit from supertags). */
export function setShowCheckbox(writer: Writer, address: NodeAddress, show: boolean | null): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, address);
  if (!canEditDoneConfigAt(graph, resolved)) {
    return false;
  }
  const expected = show === null ? undefined : show;
  if (!isProjected(resolved) && ownShowCheckbox(graph, resolved) === expected) {
    return false;
  }
  const node = nodeForWrite(writer, resolved);
  if (node === undefined || ownShowCheckbox(graph, node) === expected) {
    return false;
  }
  writer.touch(node);
  showCheckbox.write(graph.store, node, writer.command, show);
  return true;
}

/**
 * Sets a node's completion state and applies any effective `doneStateMapping` (when checked) or
 * `clearDoneStateMapping` (when unchecked) in one atomic Undo step.
 */
export function setDone(writer: Writer, address: NodeAddress, done: boolean): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, address);
  if (!canEditDoneStateAt(graph, resolved)) {
    return false;
  }
  if (!isProjected(resolved) && ownDoneRecord(graph, resolved).done === done) {
    return false;
  }
  const node = nodeForWrite(writer, resolved);
  if (node === undefined || ownDoneRecord(graph, node).done === done) {
    return false;
  }
  writer.touch(node);
  if (done) {
    doneState.write(graph.store, node, writer.command, { done: true, doneAt: Date.now() });
    if (ownShowCheckbox(graph, node) === undefined && effectiveShowCheckbox(graph, node)) {
      showCheckbox.write(graph.store, node, writer.command, true);
    }
    const mapping = effectiveDoneStateMapping(graph, node);
    if (mapping !== undefined) {
      applyDoneMapping(writer, node, mapping.rules);
    }
  } else {
    doneState.write(graph.store, node, writer.command, { done: false });
    const clearMapping = effectiveClearDoneStateMapping(graph, node);
    if (clearMapping !== undefined) {
      applyDoneMapping(writer, node, clearMapping.rules);
    }
  }
  return true;
}

/** Toggles a node's completion state, applying bidirectional field mappings when configured. */
export function toggleDone(writer: Writer, address: NodeAddress): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, address);
  if (!canEditDoneStateAt(graph, resolved)) {
    return false;
  }
  const current = ownDoneRecord(graph, storedNode(resolved)).done;
  return setDone(writer, resolved, !current);
}

/**
 * Reference-aligned 3-state checkbox cycle (`cycleDoneState` / Cmd+Enter):
 * - When a supertag supplies the checkbox: simply toggles `done`.
 * - Otherwise: no checkbox → unchecked checkbox → checked (`done = true`) → unchecked & remove own checkbox.
 */
export function cycleDoneState(writer: Writer, address: NodeAddress): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, address);
  if (!canEditDoneStateAt(graph, resolved)) {
    return false;
  }
  const target = storedNode(resolved);
  if (inheritedShowCheckbox(graph, target)) {
    return toggleDone(writer, resolved);
  }
  const own = ownShowCheckbox(graph, target);
  if (own !== true) {
    return setShowCheckbox(writer, resolved, true);
  }
  if (!ownDoneRecord(graph, target).done) {
    return setDone(writer, resolved, true);
  }
  const node = nodeForWrite(writer, resolved);
  if (node === undefined) {
    return false;
  }
  setDone(writer, node, false);
  setShowCheckbox(writer, node, null);
  return true;
}

/** Configures checked/unchecked field mapping rules on a supertag or node in one command. */
export function setDoneStateMapping(writer: Writer, address: NodeAddress, config: DoneMappingConfig): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, address);
  const checked = normalizeDoneMappingRules(config.checked);
  const unchecked = normalizeDoneMappingRules(config.unchecked);
  if (
    !canEditDoneConfigAt(graph, resolved) ||
    !acceptsDoneMappingRules(graph, checked) ||
    !acceptsDoneMappingRules(graph, unchecked)
  ) {
    return false;
  }
  const currentChecked = ownDoneStateMapping(graph, storedNode(resolved)) ?? [];
  const currentUnchecked = ownClearDoneStateMapping(graph, storedNode(resolved)) ?? [];
  if (
    !isProjected(resolved) &&
    sameDoneMappingRules(currentChecked, checked) &&
    sameDoneMappingRules(currentUnchecked, unchecked)
  ) {
    return false;
  }
  const node = nodeForWrite(writer, resolved);
  if (node === undefined) {
    return false;
  }
  const afterChecked = ownDoneStateMapping(graph, node) ?? [];
  const afterUnchecked = ownClearDoneStateMapping(graph, node) ?? [];
  if (sameDoneMappingRules(afterChecked, checked) && sameDoneMappingRules(afterUnchecked, unchecked)) {
    return false;
  }
  writer.touch(node);
  if (!sameDoneMappingRules(afterChecked, checked)) {
    doneStateMapping.write(graph.store, node, writer.command, checked.length > 0 ? checked : null);
  }
  if (!sameDoneMappingRules(afterUnchecked, unchecked)) {
    clearDoneStateMapping.write(graph.store, node, writer.command, unchecked.length > 0 ? unchecked : null);
  }
  return true;
}

/** Clears both checked and unchecked done-state field mappings on a supertag or node. */
export function clearDoneStateMappingCommand(writer: Writer, address: NodeAddress): boolean {
  return setDoneStateMapping(writer, address, { checked: [], unchecked: [] });
}
