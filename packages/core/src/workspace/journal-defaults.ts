// Purpose: Stores journal default supertags as standard field tuples inside Settings > Journaling, applies them on date creation, and provides per-period default tag commands.

import { createSupertag } from "../commands/tags.ts";
import { isBlankPlaceholderNode } from "../commands/values.ts";
import { syncDoneState } from "../done/sync.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { JOURNAL_DEFAULT_FIELD_ROLES, journalDefaultGranularityOfField } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import { JOURNAL_GRANULARITIES, type JournalGranularity } from "../journal/date.ts";
import { unlistFrom } from "../operations/listing.ts";
import { initialize } from "../operations/materialize/initialize.ts";
import { unbindOccurrence } from "../operations/owner.ts";
import { addTemplate, removeTemplate } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { allocatedGenerations, generation } from "../store/derived-id.ts";
import { addUniqueListing, listingEntriesView, readUniqueListing } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import { findOrCreateJournalPart, readJournalDate } from "./journal.ts";
import { workspaceTodayIso } from "./settings.ts";

function matchesGranularityTuple(graph: Graph, tuple: NodeId, granularity: JournalGranularity): boolean {
  return (
    isTupleType(graph, tuple) &&
    journalDefaultGranularityOfField(graph.system, tupleDefinitionRead(graph, tuple)) === granularity
  );
}

/** Live tuples currently listed under `Settings > Journaling` matching `granularity` in outline order. */
export function findJournalDefaultTuples(graph: Graph, granularity: JournalGranularity): NodeId[] {
  return listedNodes(graph, graph.system.settingsJournaling).filter((child) =>
    matchesGranularityTuple(graph, child, granularity),
  );
}

/**
 * Returns the live field tuple for `granularity` inside `Settings > Journaling`, or lazily creates
 * a deterministic derived tuple (`${settingsJournaling}:${granularity}`) so concurrent peers adding
 * defaults for the same period converge on one tuple.
 */
export function ensureJournalDefaultTuple(writer: Writer, granularity: JournalGranularity): NodeId {
  const { graph } = writer;
  const existing = findJournalDefaultTuples(graph, granularity)[0];
  if (existing !== undefined) {
    return existing;
  }
  const section = graph.system.settingsJournaling;
  const base = `${section}:${granularity}` as NodeId;
  const ids = allocatedGenerations(graph.store, base);
  const next = generation(base, ids.length);
  writer.create([
    {
      id: next,
      parent: section,
      listed: true,
      kind: "tuple",
      tupleDefinitionId: graph.system[JOURNAL_DEFAULT_FIELD_ROLES[granularity]],
    },
  ]);
  return next;
}

/**
 * Reads the ordered default supertags bound to a journal granularity from `Settings > Journaling`
 * tuples (tolerant read: ignores any non-supertag outline nodes placed under the tuple).
 *
 * Intentional difference: the reference system also evaluates plain child nodes whose name parses
 * as a cron suffix above a nested supertag, and stores an unused `Default journal` tuple. Lode
 * reads direct live supertag references only, omitting cron evaluation and `Default journal`.
 */
export function readJournalDefaultTags(graph: Graph, granularity: JournalGranularity): NodeId[] {
  const seen = new Set<NodeId>();
  const result: NodeId[] = [];
  for (const tuple of findJournalDefaultTuples(graph, granularity)) {
    for (const tag of readUniqueListing(graph.store, tuple, (candidate) => eligible(graph, candidate))) {
      if (!seen.has(tag)) {
        seen.add(tag);
        result.push(tag);
      }
    }
  }
  return result;
}

export function readAllJournalDefaultTags(graph: Graph): Readonly<Record<JournalGranularity, readonly NodeId[]>> {
  const entries = JOURNAL_GRANULARITIES.map((granularity) => [granularity, readJournalDefaultTags(graph, granularity)]);
  return Object.fromEntries(entries) as Record<JournalGranularity, readonly NodeId[]>;
}

function isJournalTagBinding(graph: Graph, tag: NodeId): boolean {
  return isSupertag(graph, tag) || !isPresent(graph, tag);
}

export function isJournalDefaultTagBound(graph: Graph, granularity: JournalGranularity, tag: NodeId): boolean {
  return (
    isJournalTagBinding(graph, tag) &&
    findJournalDefaultTuples(graph, granularity).some((tuple) => listingEntriesView(graph.store, tuple).includes(tag))
  );
}

export function addJournalDefaultTag(writer: Writer, granularity: JournalGranularity, tag: NodeId): boolean {
  const { graph } = writer;
  if (!eligible(graph, tag) || readJournalDefaultTags(graph, granularity).includes(tag)) {
    return false;
  }
  const tuple = ensureJournalDefaultTuple(writer, granularity);
  const existing = listedNodes(graph, tuple);
  const only = existing.length === 1 ? existing[0] : undefined;
  if (
    only !== undefined &&
    (only === graph.system.emptyValue || (ownerOf(graph, only) === tuple && isBlankPlaceholderNode(graph, only)))
  ) {
    unlistFrom(writer, only, tuple);
  }
  writer.touch(tuple);
  return addUniqueListing(graph.store, tuple, tag);
}

/** Creates a new supertag named `name` and binds it as a default tag for `granularity` in one Undo step. */
export function createAndAddJournalDefaultTag(
  writer: Writer,
  granularity: JournalGranularity,
  name: string,
): NodeId | undefined {
  const trimmed = name.trim();
  if (trimmed === "") {
    return undefined;
  }
  const tag = createSupertag(writer, trimmed);
  addJournalDefaultTag(writer, granularity, tag);
  return tag;
}

export function removeJournalDefaultTag(writer: Writer, granularity: JournalGranularity, tag: NodeId): boolean {
  const { graph } = writer;
  if (!isJournalTagBinding(graph, tag)) {
    return false;
  }
  let removed = false;
  for (const tuple of findJournalDefaultTuples(graph, granularity)) {
    if (unbindOccurrence(writer, tuple, tag, graph.system.schema)) {
      removed = true;
    }
  }
  return removed;
}

/**
 * Matches the reference system's `Create default {day|week|month|year} tag` command on a journal
 * period node: refuses if that granularity already has a default tag, creates a supertag named after
 * the granularity (or uses `options.tag`), registers it as the granularity default, and immediately
 * tags and initializes both the current period and the originating journal node in one Undo step.
 */
export function createDefaultJournalTag(
  writer: Writer,
  target: NodeAddress,
  options?: Readonly<{ todayIso?: string; tag?: NodeId }>,
): NodeId | undefined {
  const { graph } = writer;
  const date = readJournalDate(graph, target);
  if (date === undefined) {
    return undefined;
  }
  const { granularity } = date;
  if (readJournalDefaultTags(graph, granularity).length > 0) {
    return undefined;
  }
  if (options?.tag !== undefined && !eligible(graph, options.tag)) {
    return undefined;
  }
  const tag = options?.tag ?? createSupertag(writer, granularity);
  addJournalDefaultTag(writer, granularity, tag);

  const today = options?.todayIso ?? workspaceTodayIso(graph);
  const currentPeriod = findOrCreateJournalPart(writer, today, granularity, today);
  const targetId = storedNode(resolveAddress(graph, target));
  const recipients = currentPeriod === targetId ? [currentPeriod] : [currentPeriod, targetId];
  for (const recipient of recipients) {
    if (!(templates(graph, recipient) ?? []).includes(tag)) {
      addTemplate(writer, recipient, tag);
      initialize(writer, recipient, today);
    }
  }
  return tag;
}

/**
 * Matches the reference system's `Remove default {day|week|month|year} tag` command on a journal
 * period node: removes every configured default tag for that granularity and removes those tags from
 * the originating journal node in one Undo step.
 */
export function removeDefaultJournalTag(writer: Writer, target: NodeAddress): boolean {
  const { graph } = writer;
  const date = readJournalDate(graph, target);
  if (date === undefined) {
    return false;
  }
  const { granularity } = date;
  const tags = readJournalDefaultTags(graph, granularity);
  if (tags.length === 0) {
    return false;
  }
  const host = storedNode(resolveAddress(graph, target));
  let changed = false;
  for (const tag of tags) {
    if (removeJournalDefaultTag(writer, granularity, tag)) {
      changed = true;
    }
    if ((templates(graph, host) ?? []).includes(tag)) {
      removeTemplate(writer, host, tag);
      syncDoneState(writer, host);
      changed = true;
    }
  }
  return changed;
}

export function applyJournalDefaults(
  writer: Writer,
  node: NodeId,
  granularity: JournalGranularity,
  todayIso?: string,
): void {
  const tags = readJournalDefaultTags(writer.graph, granularity).filter((tag) => eligible(writer.graph, tag));
  if (tags.length === 0) {
    return;
  }
  // Each creation uses its observed defaults. Concurrent creations merge through the normal tag
  // and field primitives, so an undo withdraws only that replica's contributions.
  for (const tag of tags) {
    addTemplate(writer, node, tag);
  }
  initialize(writer, node, todayIso);
}

function eligible(graph: Graph, tag: NodeId): boolean {
  return isPresent(graph, tag) && canNavigateTo(graph, tag) && isSupertag(graph, tag);
}
