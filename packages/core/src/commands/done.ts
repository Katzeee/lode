// Purpose: Toggles node checkbox display, completion state, 3-state cycling, and bidirectional done-state field mappings.

import {
  effectiveClearDoneStateMapping,
  effectiveDoneStateMapping,
  effectiveShowCheckbox,
  inheritedShowCheckbox,
  isDoneRead,
  isUsableDoneMappingValue,
  ownClearDoneStateMapping,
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
import { isLockedSettingsNode } from "../operations/guards.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { clearDoneStateMapping, doneState, doneStateMapping, showCheckbox } from "../store/facts.ts";
import { isUsableNewLocalField } from "../views/validate.ts";
import { addressForWrite, distinctAddresses, nodeForWrite } from "./address.ts";

function canEditDoneConfigAt(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  const node = storedNode(resolved);
  return (
    isPresent(graph, node) &&
    !isInTrash(graph, node) &&
    !isSystemNode(graph.system, node) &&
    !isNavigationContainer(graph.system, node) &&
    !isLockedSettingsNode(graph, node) &&
    !isHomepageContainer(graph, node) &&
    !isInsideOptionalFieldsContainer(graph, node) &&
    (!isProjected(resolved) || showsProjectedRow(graph, resolved))
  );
}

export function canEditDoneStateAt(graph: Graph, address: NodeAddress): boolean {
  const resolved = resolveAddress(graph, address);
  return canEditDoneConfigAt(graph, resolved) && !isTupleType(graph, storedNode(resolved));
}

function acceptsDoneMappingRules(graph: Graph, rules: readonly DoneMappingRule[]): boolean {
  return rules.every((rule) => {
    if (!isUsableNewLocalField(graph, rule.field)) {
      return false;
    }
    return rule.action === "clear"
      ? true
      : rule.values.length > 0 && rule.values.every((value) => isUsableDoneMappingValue(graph, value));
  });
}

function isAddressList(target: NodeAddress | readonly NodeAddress[]): target is readonly NodeAddress[] {
  return Array.isArray(target);
}

function toAddressList(target: NodeAddress | readonly NodeAddress[]): readonly NodeAddress[] {
  return isAddressList(target) ? target : [target];
}

function setShowCheckboxOne(writer: Writer, address: NodeAddress, show: boolean | null): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, address);
  if (!canEditDoneConfigAt(graph, resolved)) {
    return false;
  }
  const expected = show === null ? undefined : show;
  if (ownShowCheckbox(graph, storedNode(resolved)) === expected) {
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

/** Sets or clears checkbox display on one or more nodes (`null` clears to inherit from supertags) in one Undo step. */
export function setShowCheckbox(
  writer: Writer,
  target: NodeAddress | readonly NodeAddress[],
  show: boolean | null,
): boolean {
  let changed = false;
  for (const each of distinctAddresses(writer, toAddressList(target))) {
    if (setShowCheckboxOne(writer, addressForWrite(writer, each), show)) {
      changed = true;
    }
  }
  return changed;
}

/**
 * Toggles effective checkbox display across one or more nodes in one Undo step: hides checkboxes
 * when every eligible node currently displays one (storing `false` only when inherited, else `null`),
 * and shows checkboxes otherwise.
 */
export function toggleShowCheckbox(writer: Writer, target: NodeAddress | readonly NodeAddress[]): boolean {
  const { graph } = writer;
  const eligible = distinctAddresses(writer, toAddressList(target)).filter((each) => canEditDoneConfigAt(graph, each));
  if (eligible.length === 0) {
    return false;
  }
  const allShown = eligible.every((each) => effectiveShowCheckbox(graph, storedNode(resolveAddress(graph, each))));
  let changed = false;
  for (const each of eligible) {
    const resolved = addressForWrite(writer, each);
    const value = allShown ? (inheritedShowCheckbox(graph, storedNode(resolved)) ? false : null) : true;
    if (setShowCheckboxOne(writer, resolved, value)) {
      changed = true;
    }
  }
  return changed;
}

function setDoneOne(writer: Writer, address: NodeAddress, done: boolean): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, address);
  if (!canEditDoneStateAt(graph, resolved)) {
    return false;
  }
  if (isDoneRead(graph, storedNode(resolved)) === done) {
    return false;
  }
  const node = nodeForWrite(writer, resolved);
  if (node === undefined || isDoneRead(graph, node) === done) {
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

/**
 * Sets completion state on one or more nodes and applies any effective `doneStateMapping` (checked)
 * or `clearDoneStateMapping` (unchecked) in one atomic Undo step.
 */
export function setDone(writer: Writer, target: NodeAddress | readonly NodeAddress[], done: boolean): boolean {
  let changed = false;
  for (const each of distinctAddresses(writer, toAddressList(target))) {
    if (setDoneOne(writer, addressForWrite(writer, each), done)) {
      changed = true;
    }
  }
  return changed;
}

/** Toggles completion state across one or more nodes in one step: marks all done if any is open, else all open. */
export function toggleDone(writer: Writer, target: NodeAddress | readonly NodeAddress[]): boolean {
  const { graph } = writer;
  const eligible = distinctAddresses(writer, toAddressList(target)).filter((each) => canEditDoneStateAt(graph, each));
  if (eligible.length === 0) {
    return false;
  }
  const allDone = eligible.every((each) => isDoneRead(graph, storedNode(resolveAddress(graph, each))));
  return setDone(writer, eligible, !allDone);
}

/**
 * Reference-aligned 3-state checkbox cycle (`Cmd/Ctrl+Enter`) across one or more nodes in one Undo step:
 * 1. If any eligible node lacks a checkbox, show checkboxes on every node that still lacks one
 *    (re-checking dynamically so enabling a supertag never spills its instances into "done").
 * 2. Else if any eligible node is not done, mark those open nodes done.
 * 3. Else (all have checkboxes and are done), uncheck every eligible node and clear non-inherited own checkboxes.
 */
export function cycleDoneState(writer: Writer, target: NodeAddress | readonly NodeAddress[]): boolean {
  const { graph } = writer;
  const eligible = distinctAddresses(writer, toAddressList(target)).filter((each) => canEditDoneStateAt(graph, each));
  if (eligible.length === 0) {
    return false;
  }
  const hasWithoutCheckbox = eligible.some(
    (each) => !effectiveShowCheckbox(graph, storedNode(resolveAddress(graph, each))),
  );
  if (hasWithoutCheckbox) {
    let changed = false;
    for (const each of eligible) {
      const addr = addressForWrite(writer, each);
      if (
        !effectiveShowCheckbox(graph, storedNode(resolveAddress(graph, addr))) &&
        setShowCheckboxOne(writer, addr, true)
      ) {
        changed = true;
      }
    }
    return changed;
  }
  const notDone = eligible.filter((each) => !isDoneRead(graph, storedNode(resolveAddress(graph, each))));
  if (notDone.length > 0) {
    let changed = false;
    for (const each of notDone) {
      const addr = addressForWrite(writer, each);
      if (!isDoneRead(graph, storedNode(resolveAddress(graph, addr))) && setDoneOne(writer, addr, true)) {
        changed = true;
      }
    }
    return changed;
  }
  let changed = false;
  for (const each of eligible) {
    const addr = addressForWrite(writer, each);
    const resolved = resolveAddress(graph, addr);
    if (!canEditDoneStateAt(graph, resolved)) {
      continue;
    }
    const targetNode = storedNode(resolved);
    if (inheritedShowCheckbox(graph, targetNode)) {
      if (setDoneOne(writer, resolved, false)) {
        changed = true;
      }
      continue;
    }
    const node = nodeForWrite(writer, resolved);
    if (node === undefined) {
      continue;
    }
    const clearedDone = setDoneOne(writer, node, false);
    const clearedBox = setShowCheckboxOne(writer, node, null);
    if (clearedDone || clearedBox) {
      changed = true;
    }
  }
  return changed;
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
  if (sameDoneMappingRules(currentChecked, checked) && sameDoneMappingRules(currentUnchecked, unchecked)) {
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
