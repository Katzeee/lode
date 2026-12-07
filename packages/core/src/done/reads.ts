// Purpose: Reads effective checkbox visibility, completion state, and inherited done-state field mappings.

import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isInsideOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash, isPresent, tupleDefinitionRead } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { materializeAsSelf } from "../projection/sharing.ts";
import { clearDoneStateMapping, creation, doneState, doneStateMapping, real, showCheckbox } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { allTemplates, allTemplatesChildFirst } from "../tags/sources.ts";
import { isUsableNewLocalField } from "../views/validate.ts";
import {
  normalizeDoneMappingRules,
  type DoneMappingRule,
  type DoneRecord,
  type EffectiveDoneMapping,
  type EffectiveDoneState,
} from "./types.ts";

/** Own stored completion record on `node`, falling back to creation fact until `real`. */
export function ownDoneRecord(graph: Graph, node: NodeId): DoneRecord {
  if (!isPresent(graph, node)) {
    return { done: false };
  }
  const edited = doneState.read(graph.store, node);
  if (edited !== undefined) {
    return edited;
  }
  const base = real.read(graph.store, node) ? undefined : creation.doneState.read(graph.store, node);
  return base ?? { done: false };
}

/**
 * Whether `value` is a live local node allowed as a done-state mapping target value.
 * Shared domain nodes (`materializeAsSelf`: field definitions and their option values) remain valid
 * even when their defining tuple lives inside an optional-fields container, whereas the container
 * itself and private optional-tuple defaults are excluded.
 */
export function isUsableDoneMappingValue(graph: Graph, value: NodeId): boolean {
  return (
    graph.store.has(value) &&
    isPresent(graph, value) &&
    !isInTrash(graph, value) &&
    !isSystemNode(graph.system, value) &&
    !isNavigationContainer(graph.system, value) &&
    !isHomepageContainer(graph, value) &&
    (!isInsideOptionalFieldsContainer(graph, value) || materializeAsSelf(graph, value))
  );
}

/**
 * Filters `rules` to live, enforceable value-matching rules (usable field + at least one usable
 * target value). Used symmetrically by both read evaluation and checkbox writes so a trashed field
 * or trashed target value never leaves `setDone` producing an invisible write.
 */
export function activeValueMappingRules(graph: Graph, rules: readonly DoneMappingRule[]): DoneMappingRule[] {
  const active: DoneMappingRule[] = [];
  for (const rule of rules) {
    if (rule.action !== "setValues" || !isUsableNewLocalField(graph, rule.field)) {
      continue;
    }
    const validValues = rule.values.filter((value) => isUsableDoneMappingValue(graph, value));
    if (validValues.length > 0) {
      active.push({ field: rule.field, action: "setValues", values: validValues });
    }
  }
  return active;
}

/**
 * Effective completion state of `node`.
 *
 * Concurrent CRDT policy: when a non-supertag node has at least one live value-based rule in its
 * effective `doneStateMapping`, completion derives from the current merged field values
 * (`evaluateMappedDone`, matching the reference system's `doneStateApi.isDone()`), so concurrent
 * field deletions/edits and checkbox toggles never converge to a stale "done without mapped field"
 * state. The stored `doneState` register retains `doneAt`, preserves completion when the supertag
 * is removed, handles dead/trashed mapping targets without blocking checkbox toggles, and honors an
 * explicit serial uncheck (`overrideMapped`) when no `clearDoneStateMapping` clears the field.
 */
export function isDoneRead(graph: Graph, node: NodeId): boolean {
  if (!isPresent(graph, node)) {
    return false;
  }
  const own = ownDoneRecord(graph, node);
  if (!isSupertag(graph, node)) {
    const mapping = effectiveDoneStateMapping(graph, node);
    const activeRules = mapping === undefined ? [] : activeValueMappingRules(graph, mapping.rules);
    if (activeRules.length > 0) {
      return evaluateMappedDone(graph, node, activeRules) ? !(own.overrideMapped === true && !own.done) : false;
    }
  }
  return own.done;
}

export function doneAtRead(graph: Graph, node: NodeId): number | undefined {
  if (!isDoneRead(graph, node)) {
    return undefined;
  }
  const record = ownDoneRecord(graph, node);
  return record.done ? record.doneAt : undefined;
}

/** Own checkbox setting on `node` (`undefined` means inherit from supertags). */
export function ownShowCheckbox(graph: Graph, node: NodeId): boolean | undefined {
  if (!isPresent(graph, node)) {
    return undefined;
  }
  const edited = showCheckbox.read(graph.store, node);
  if (edited !== undefined) {
    return edited === null ? undefined : edited;
  }
  return real.read(graph.store, node) ? undefined : creation.showCheckbox.read(graph.store, node);
}

/** Whether any non-system supertag in `node`'s inheritance chain enables checkbox display. */
export function inheritedShowCheckbox(graph: Graph, node: NodeId): boolean {
  return isPresent(graph, node)
    ? allTemplates(graph, node).some(
        (tag) => !isSystemNode(graph.system, tag) && !isInTrash(graph, tag) && ownShowCheckbox(graph, tag) === true,
      )
    : false;
}

/** Effective checkbox visibility: own explicit setting overrides supertag inheritance. */
export function effectiveShowCheckbox(graph: Graph, node: NodeId): boolean {
  const own = ownShowCheckbox(graph, node);
  return own !== undefined ? own : inheritedShowCheckbox(graph, node);
}

/** Own checked-state mapping rules stored on `node`, if any. */
export function ownDoneStateMapping(graph: Graph, node: NodeId): DoneMappingRule[] | undefined {
  if (!isPresent(graph, node)) {
    return undefined;
  }
  const edited = doneStateMapping.read(graph.store, node);
  const raw =
    edited !== undefined
      ? edited === null
        ? undefined
        : edited
      : real.read(graph.store, node)
        ? undefined
        : creation.doneStateMapping.read(graph.store, node);
  return raw === undefined || raw.length === 0 ? undefined : normalizeDoneMappingRules(raw);
}

/** Own unchecked-state mapping rules stored on `node`, if any. */
export function ownClearDoneStateMapping(graph: Graph, node: NodeId): DoneMappingRule[] | undefined {
  if (!isPresent(graph, node)) {
    return undefined;
  }
  const edited = clearDoneStateMapping.read(graph.store, node);
  const raw =
    edited !== undefined
      ? edited === null
        ? undefined
        : edited
      : real.read(graph.store, node)
        ? undefined
        : creation.clearDoneStateMapping.read(graph.store, node);
  return raw === undefined || raw.length === 0 ? undefined : normalizeDoneMappingRules(raw);
}

/**
 * Walks `node`'s live supertag inheritance chain with each child supertag before its own ancestors
 * while preserving direct tag order.
 *
 * Intentional difference from the reference system: the reference system resolves inherited done
 * mappings via `allTemplates.find(...)`, which visits ancestors before descendants and causes a
 * parent supertag's mapping to shadow a child supertag's override. Lode visits each tag before its
 * ancestors so a more specific supertag (e.g. `#Bug` extending `#Task`) overrides its parent's
 * mapping while preserving direct tag priority.
 */
function childFirstSupertags(graph: Graph, node: NodeId): NodeId[] {
  return allTemplatesChildFirst(graph, node).filter(
    (tag) => !isSystemNode(graph.system, tag) && isSupertag(graph, tag) && !isInTrash(graph, tag),
  );
}

/** Resolves effective checked-state mapping rules and the node/supertag that supplied them. */
export function effectiveDoneStateMapping(
  graph: Graph,
  node: NodeId,
): { readonly rules: readonly DoneMappingRule[]; readonly source: NodeId } | undefined {
  if (!isPresent(graph, node) || isInTrash(graph, node)) {
    return undefined;
  }
  if (effectiveShowCheckbox(graph, node)) {
    const own = ownDoneStateMapping(graph, node);
    if (own !== undefined) {
      return { rules: own, source: node };
    }
  }
  for (const tag of childFirstSupertags(graph, node)) {
    if (effectiveShowCheckbox(graph, tag)) {
      const rules = ownDoneStateMapping(graph, tag);
      if (rules !== undefined) {
        return { rules, source: tag };
      }
    }
  }
  return undefined;
}

/** Resolves effective unchecked-state mapping rules and the node/supertag that supplied them. */
export function effectiveClearDoneStateMapping(
  graph: Graph,
  node: NodeId,
): { readonly rules: readonly DoneMappingRule[]; readonly source: NodeId } | undefined {
  if (!isPresent(graph, node) || isInTrash(graph, node)) {
    return undefined;
  }
  if (effectiveShowCheckbox(graph, node)) {
    const own = ownClearDoneStateMapping(graph, node);
    if (own !== undefined) {
      return { rules: own, source: node };
    }
  }
  for (const tag of childFirstSupertags(graph, node)) {
    if (effectiveShowCheckbox(graph, tag)) {
      const rules = ownClearDoneStateMapping(graph, tag);
      if (rules !== undefined) {
        return { rules, source: tag };
      }
    }
  }
  return undefined;
}

/**
 * Evaluates whether `node`'s own field tuples satisfy `rules` using OR semantics (matching the
 * reference system's `mappedDoneStateImpl`): true if any `setValues` rule matches a value currently
 * listed by `node`'s tuple for that field.
 */
export function evaluateMappedDone(graph: Graph, node: NodeId, rules: readonly DoneMappingRule[]): boolean {
  const tuplesByField = new Map<NodeId, NodeId>();
  for (const child of listedNodes(graph, node)) {
    if (!isPresent(graph, child) || isInTrash(graph, child) || !isTupleType(graph, child)) {
      continue;
    }
    const def = tupleDefinitionRead(graph, child);
    if (def !== undefined && !tuplesByField.has(def)) {
      tuplesByField.set(def, child);
    }
  }
  for (const rule of rules) {
    if (rule.action !== "setValues") {
      continue;
    }
    const tuple = tuplesByField.get(rule.field);
    if (tuple === undefined) {
      continue;
    }
    const currentValues = listedNodes(graph, tuple);
    if (rule.values.some((target) => currentValues.includes(target))) {
      return true;
    }
  }
  return false;
}

/** Reads the effective resolved checkbox and completion state of `address`. */
export function readDoneState(graph: Graph, address: NodeAddress): EffectiveDoneState {
  const node = storedNode(resolveAddress(graph, address));
  const done = isDoneRead(graph, node);
  const doneAt = done ? doneAtRead(graph, node) : undefined;
  const ownCheckbox = ownShowCheckbox(graph, node);
  const inheritedCheckbox = inheritedShowCheckbox(graph, node);
  const mapping = effectiveDoneStateMapping(graph, node);
  return {
    isDone: done,
    doneAt,
    showCheckbox: ownCheckbox !== undefined ? ownCheckbox : inheritedCheckbox,
    ownShowCheckbox: ownCheckbox,
    inheritedShowCheckbox: inheritedCheckbox,
    hasMapping: mapping !== undefined,
    mappingSource: mapping?.source,
  };
}

/** Reads the effective checked/unchecked field mapping rules and their sources for `address`. */
export function readDoneStateMapping(graph: Graph, address: NodeAddress): EffectiveDoneMapping {
  const node = storedNode(resolveAddress(graph, address));
  const checked = effectiveDoneStateMapping(graph, node);
  const unchecked = effectiveClearDoneStateMapping(graph, node);
  return {
    checked: checked?.rules ?? [],
    unchecked: unchecked?.rules ?? [],
    checkedSource: checked?.source,
    uncheckedSource: unchecked?.source,
  };
}
