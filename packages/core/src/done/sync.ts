// Purpose: Synchronizes node done state from field/tag changes and applies done-state field mapping rules on checkbox toggles.

import { isHomepageContainer } from "../graph/homepage.ts";
import { isInsideOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { entryIndexForInsert, listedNodes } from "../graph/occurrences.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { deleteMe } from "../operations/delete.ts";
import { addChild, unlistFrom } from "../operations/listing.ts";
import { fieldZoneIndex } from "../operations/optional-fields.ts";
import { moveChildTo, moveToTrash } from "../operations/owner.ts";
import { replaceValue } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { doneState, showCheckbox } from "../store/facts.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import {
  activeValueMappingRules,
  effectiveDoneStateMapping,
  effectiveShowCheckbox,
  evaluateMappedDone,
  isUsableDoneMappingValue,
  ownDoneRecord,
  ownShowCheckbox,
} from "./reads.ts";
import type { DoneMappingRule } from "./types.ts";

function findOwnTupleByField(writer: Writer, host: NodeId, field: NodeId): NodeId | undefined {
  const { graph } = writer;
  for (const child of listedNodes(graph, host)) {
    if (isPresent(graph, child) && !isInTrash(graph, child) && isTupleType(graph, child)) {
      if (tupleDefinitionRead(graph, child) === field) {
        return child;
      }
    }
  }
  return undefined;
}

/**
 * Updates `tuple`'s first value to `target` while preserving any additional user-authored values at
 * positions `1..` (their ids, order, ownership, and subtrees), matching the reference system's
 * `doMappedDoneState → tupleValue setter` semantics.
 */
function applyFirstTupleValue(writer: Writer, tuple: NodeId, target: NodeId): void {
  const { graph } = writer;
  const current = listedNodes(graph, tuple);
  if (current.length === 0) {
    addChild(writer, tuple, target);
    return;
  }
  const firstCurrent = current[0]!;
  if (firstCurrent === target) {
    return;
  }
  if (current.includes(target)) {
    writer.touch(tuple);
    moveChildTo(writer, target, tuple, tuple, 0);
    if (ownerOf(graph, firstCurrent) === tuple) {
      moveToTrash(writer, firstCurrent);
    }
    unlistFrom(writer, firstCurrent, tuple);
  } else {
    replaceValue(writer, tuple, firstCurrent, target);
  }
}

/**
 * Applies `rules` (from `doneStateMapping` or `clearDoneStateMapping`) to `node` inside the current
 * command so checkbox toggle and mapped field updates share one atomic Undo step.
 *
 * Intentional difference from the reference system (defect correction): the reference system's
 * `doMappedDoneState` guards writes with `a?.tupleValue?.isEmpty || ...`, which silently skips
 * setting the mapped value whenever `node` already has an empty tuple for `rule.field`. Lode writes
 * `rule.values` into an existing tuple regardless of whether its current value is empty.
 */
export function applyDoneMapping(writer: Writer, node: NodeId, rules: readonly DoneMappingRule[]): void {
  const { graph } = writer;
  const seenFields = new Set<NodeId>();
  for (const rule of rules) {
    if (seenFields.has(rule.field)) {
      continue;
    }
    seenFields.add(rule.field);
    const existingTuple = findOwnTupleByField(writer, node, rule.field);
    if (rule.action === "clear") {
      if (existingTuple !== undefined) {
        deleteMe(writer, existingTuple, node);
      }
      continue;
    }
    if (
      !graph.store.has(rule.field) ||
      !isPresent(graph, rule.field) ||
      isInTrash(graph, rule.field) ||
      isSystemNode(graph.system, rule.field)
    ) {
      continue;
    }
    // All values in a `setValues` rule participate in OR matching (`evaluateMappedDone`), while
    // checkbox writes apply only the primary value (`validValues[0]`), matching `doMappedDoneState`.
    const primaryValue = rule.values.find((value) => isUsableDoneMappingValue(graph, value));
    if (primaryValue === undefined) {
      continue;
    }
    if (existingTuple !== undefined) {
      applyFirstTupleValue(writer, existingTuple, primaryValue);
    } else {
      const tuple = newNodeId();
      const index = entryIndexForInsert(graph, node, fieldZoneIndex(writer, node));
      writer.create([{ id: tuple, parent: node, listed: true, index, kind: "tuple", tupleDefinitionId: rule.field }]);
      addChild(writer, tuple, primaryValue);
    }
  }
}

/**
 * Synchronizes `target`'s completion state with its effective `doneStateMapping` after a tag or
 * field value mutation, in the same command. If `target` is a tuple, delegates to its owner.
 */
export function syncDoneState(writer: Writer, target: NodeId | undefined): void {
  if (target === undefined) {
    return;
  }
  const { graph } = writer;
  if (!isPresent(graph, target)) {
    return;
  }
  if (isTupleType(graph, target)) {
    syncDoneState(writer, ownerOf(graph, target));
    return;
  }
  if (
    isInTrash(graph, target) ||
    isSystemNode(graph.system, target) ||
    isNavigationContainer(graph.system, target) ||
    isSupertag(graph, target) ||
    isHomepageContainer(graph, target) ||
    isInsideOptionalFieldsContainer(graph, target)
  ) {
    return;
  }
  const mapping = effectiveDoneStateMapping(graph, target);
  const activeRules = mapping === undefined ? [] : activeValueMappingRules(graph, mapping.rules);
  if (activeRules.length === 0) {
    return;
  }
  const mapped = evaluateMappedDone(graph, target, activeRules);
  const own = ownDoneRecord(graph, target);
  if (mapped && (!own.done || own.overrideMapped)) {
    writer.touch(target);
    doneState.write(graph.store, target, writer.command, { done: true, doneAt: Date.now() });
    if (ownShowCheckbox(graph, target) === undefined && effectiveShowCheckbox(graph, target)) {
      showCheckbox.write(graph.store, target, writer.command, true);
    }
  } else if (!mapped && (own.done || own.overrideMapped)) {
    writer.touch(target);
    doneState.write(graph.store, target, writer.command, { done: false });
  }
}

/**
 * Keeps `node`'s completion state consistent after a tag removal: if another supertag still
 * supplies live value-mapping rules, syncs against it; otherwise persists the exact visible
 * completion state the user saw before untagging so a stale concurrent `doneState` register never
 * resurfaces when the last mapping tag is removed.
 */
export function syncDoneAfterTagRemoval(
  writer: Writer,
  node: NodeId,
  previousDone: boolean,
  previousDoneAt: number | undefined,
): void {
  const { graph } = writer;
  if (
    !isPresent(graph, node) ||
    isInTrash(graph, node) ||
    isSystemNode(graph.system, node) ||
    isNavigationContainer(graph.system, node) ||
    isSupertag(graph, node) ||
    isHomepageContainer(graph, node) ||
    isInsideOptionalFieldsContainer(graph, node)
  ) {
    return;
  }
  const mapping = effectiveDoneStateMapping(graph, node);
  const activeRules = mapping === undefined ? [] : activeValueMappingRules(graph, mapping.rules);
  if (activeRules.length > 0) {
    syncDoneState(writer, node);
    return;
  }
  const own = ownDoneRecord(graph, node);
  if (!previousDone && (own.done || own.overrideMapped)) {
    writer.touch(node);
    doneState.write(graph.store, node, writer.command, { done: false });
  } else if (previousDone && (!own.done || own.overrideMapped)) {
    writer.touch(node);
    doneState.write(graph.store, node, writer.command, { done: true, doneAt: previousDoneAt ?? Date.now() });
  }
}
