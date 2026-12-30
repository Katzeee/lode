// Purpose: Reads and writes node-native CRDT workspace settings (Date/Time Time Zone tuple and Move targets section) with causal convergence and single-step Undo.

import { nameString, writableName } from "../graph/content.ts";
import { kindRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo, isInsideSettings } from "../graph/navigation.ts";
import { activeTimezoneValueNode, lists } from "../graph/occurrences.ts";
import { isInsideOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { ownerOf } from "../graph/presence.ts";
import { isInsideSearchExpression } from "../graph/search-expression.ts";
import {
  normalizeIanaTimezone,
  resolveWorkspaceTodayIso,
  sameTimezoneSetting,
  type WorkspaceTimezoneSetting,
} from "../journal/date.ts";
import { moveChildTo, setOwner } from "../operations/owner.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { timezoneValue } from "../store/facts.ts";
import { addUniqueListing, deleteListings, listingEntriesView, readUniqueListing } from "../store/listings.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";

const DEFAULT_WORKSPACE_TIMEZONE: WorkspaceTimezoneSetting = { mode: "auto" };

/**
 * Reads the workspace's timezone from `Settings > Date/Time settings > Time Zone` (`settingsTimezoneTuple`).
 *
 * Intentional difference: the reference system writes the host's detected timezone string into the
 * workspace graph on UI focus/click when in Auto mode (to serve server-side jobs). Lode is
 * local-first with no server-side cron runner, so Auto leaves the `Time Zone` tuple empty (no
 * silent background CRDT writes) while matching the reference system's observable Auto/Manual behaviour.
 */
export function readWorkspaceTimezone(graph: Graph): WorkspaceTimezoneSetting {
  const active = activeTimezoneValueNode(graph);
  if (active === undefined) {
    return DEFAULT_WORKSPACE_TIMEZONE;
  }
  const canonical = normalizeIanaTimezone(nameString(graph, active));
  return canonical === undefined ? DEFAULT_WORKSPACE_TIMEZONE : { mode: "manual", timezone: canonical };
}

/**
 * Updates `Settings > Date/Time settings > Time Zone` (`auto` or validated IANA `manual`),
 * returning whether it changed. Each manual write allocates a locked value node owned by
 * `settingsTimezoneTuple` and records its causal pointer via `timezoneValue` (or `null` for Auto),
 * so concurrent peers never interleave a shared `LoroText` and cross-origin/remote Undo never
 * resurrects a superseded timezone value.
 */
export function setWorkspaceTimezone(writer: Writer, setting: WorkspaceTimezoneSetting): boolean {
  const { graph } = writer;
  let normalized: WorkspaceTimezoneSetting;
  if (setting.mode === "auto") {
    normalized = DEFAULT_WORKSPACE_TIMEZONE;
  } else {
    const canonical = normalizeIanaTimezone(setting.timezone);
    if (canonical === undefined) {
      return false;
    }
    normalized = { mode: "manual", timezone: canonical };
  }
  const current = readWorkspaceTimezone(graph);
  if (sameTimezoneSetting(current, normalized)) {
    return false;
  }
  const tuple = graph.system.settingsTimezoneTuple;
  if (normalized.mode === "auto") {
    writer.touch(tuple);
    timezoneValue.write(graph.store, tuple, writer.command, null);
    return true;
  }
  const valueId = newNodeId();
  writer.create([{ id: valueId, parent: tuple, listed: false }]);
  writableName(graph, valueId).insert(0, normalized.timezone);
  writer.touch(tuple);
  timezoneValue.write(graph.store, tuple, writer.command, valueId);
  return true;
}

/** Resolves "Today" (`YYYY-MM-DD`) in this workspace's configured timezone. */
export function workspaceTodayIso(graph: Graph, now: Date = new Date(), systemTimezone?: string): string {
  return resolveWorkspaceTodayIso(readWorkspaceTimezone(graph), now, systemTimezone);
}

/** Whether `target` is a live user node eligible to be saved in the workspace's Move targets section. */
export function canBeMoveTarget(graph: Graph, target: NodeAddress): boolean {
  const resolved = resolveAddress(graph, target);
  if (isProjected(resolved)) {
    return false;
  }
  const id = storedNode(resolved);
  const { system } = graph;
  const ownedDirectlyInMoveTargets = ownerOf(graph, id) === system.settingsMoveTargets;
  if (
    !graph.store.has(id) ||
    !canNavigateTo(graph, id) ||
    (isInsideSettings(graph, id) && !ownedDirectlyInMoveTargets) ||
    id === system.home ||
    id === system.library ||
    id === system.schema ||
    isInsideSearchExpression(graph, id) ||
    isInsideOptionalFieldsContainer(graph, id) ||
    isSupertag(graph, id) ||
    isFieldDefinition(graph, id)
  ) {
    return false;
  }
  const kind = kindRead(graph, id);
  return kind !== "search" && kind !== "tuple";
}

/** Ordered unique saved move target node ids under `Settings > Move targets`, excluding trashed or ineligible nodes. */
export function readMoveTargets(graph: Graph): NodeId[] {
  const section = graph.system.settingsMoveTargets;
  return readUniqueListing(graph.store, section, (id) => canBeMoveTarget(graph, id));
}

export function isMoveTarget(graph: Graph, target: NodeAddress): boolean {
  const resolved = resolveAddress(graph, target);
  return !isProjected(resolved) && readMoveTargets(graph).includes(resolved);
}

/** Whether `target` has a stored listing in `Settings > Move targets` (even if currently ineligible, e.g. converted to search). */
export function isMoveTargetBound(graph: Graph, target: NodeAddress): boolean {
  const resolved = resolveAddress(graph, target);
  return !isProjected(resolved) && listingEntriesView(graph.store, graph.system.settingsMoveTargets).includes(resolved);
}

/** Adds a workspace node reference to `Settings > Move targets`. */
export function addMoveTarget(writer: Writer, target: NodeAddress): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, target);
  return isProjected(resolved) || !canBeMoveTarget(graph, resolved)
    ? false
    : addUniqueListing(graph.store, graph.system.settingsMoveTargets, resolved);
}

/**
 * Removes a saved Move target: when `Settings > Move targets` physically owns the node (created
 * directly inside the section), relocates it to Library to match the reference system; otherwise
 * removes only the reference listing without touching the node's owner.
 */
export function removeMoveTarget(writer: Writer, target: NodeAddress): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, target);
  if (isProjected(resolved)) {
    return false;
  }
  const section = graph.system.settingsMoveTargets;
  if (!listingEntriesView(graph.store, section).includes(resolved)) {
    return false;
  }
  if (ownerOf(graph, resolved) === section) {
    const { library } = graph.system;
    return lists(graph, library, resolved)
      ? setOwner(writer, resolved, library) && deleteListings(graph.store, section, resolved)
      : moveChildTo(writer, resolved, section, library);
  }
  return deleteListings(graph.store, section, resolved);
}
