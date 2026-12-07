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
  effectiveDoneStateMapping,
  effectiveShowCheckbox,
  evaluateMappedDone,
  hasValueMappingRules,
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
 * Updates `tuple`'s first value to `values[0]` while preserving any additional user-authored values
 * at positions `1..` (their ids, order, ownership, and subtrees), matching the reference system's
 * `doMappedDoneState → tupleValue setter` semantics. Any extra values in `values.slice(1)` are
 * appended only if not already listed.
 */
function applyTupleValues(writer: Writer, tuple: NodeId, values: readonly NodeId[]): void {
  const { graph } = writer;
  const current = listedNodes(graph, tuple);
  if (current.length === 0) {
    for (const value of values) {
      addChild(writer, tuple, value);
    }
    return;
  }
  const firstTarget = values[0]!;
  const firstCurrent = current[0]!;
  if (firstCurrent !== firstTarget) {
    if (current.includes(firstTarget)) {
      writer.touch(tuple);
      moveChildTo(writer, firstTarget, tuple, tuple, 0);
      if (ownerOf(graph, firstCurrent) === tuple) {
        moveToTrash(writer, firstCurrent);
      }
      unlistFrom(writer, firstCurrent, tuple);
    } else {
      replaceValue(writer, tuple, firstCurrent, firstTarget);
    }
  }
  for (const extra of values.slice(1)) {
    if (!listedNodes(graph, tuple).includes(extra)) {
      addChild(writer, tuple, extra);
    }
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
    const validValues = rule.values.filter((value) => isUsableDoneMappingValue(graph, value));
    if (validValues.length === 0) {
      continue;
    }
    if (existingTuple !== undefined) {
      applyTupleValues(writer, existingTuple, validValues);
    } else {
      const tuple = newNodeId();
      const index = entryIndexForInsert(graph, node, fieldZoneIndex(writer, node));
      writer.create([{ id: tuple, parent: node, listed: true, index, kind: "tuple", tupleDefinitionId: rule.field }]);
      for (const value of validValues) {
        addChild(writer, tuple, value);
      }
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
  if (mapping === undefined || !hasValueMappingRules(mapping.rules)) {
    return;
  }
  const mapped = evaluateMappedDone(graph, target, mapping.rules);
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
