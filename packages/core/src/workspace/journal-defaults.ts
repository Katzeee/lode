// Purpose: Stores journal defaults as ordered workspace references, applies them on date creation, and provides per-period default tag commands.

import { createSupertag } from "../commands/tags.ts";
import { syncDoneState } from "../done/sync.ts";
import type { Graph } from "../graph/graph.ts";
import { isSystemNode, JOURNAL_DEFAULT_ROLES } from "../graph/system-nodes.ts";
import type { JournalGranularity } from "../journal/date.ts";
import { initialize } from "../operations/materialize/initialize.ts";
import { addTemplate, removeTemplate } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { storedNode, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { deleteListings, insertListing, listingEntries } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import { findOrCreateJournalPart, readJournalDate } from "./journal.ts";

export function readJournalDefaultTags(graph: Graph, granularity: JournalGranularity): NodeId[] {
  return [...new Set(listingEntries(graph.store, graph.system[JOURNAL_DEFAULT_ROLES[granularity]]))];
}

export function addJournalDefaultTag(writer: Writer, granularity: JournalGranularity, tag: NodeId): boolean {
  const { graph } = writer;
  if (!eligible(graph, tag) || readJournalDefaultTags(graph, granularity).includes(tag)) {
    return false;
  }
  insertListing(graph.store, graph.system[JOURNAL_DEFAULT_ROLES[granularity]], tag);
  return true;
}

export function removeJournalDefaultTag(writer: Writer, granularity: JournalGranularity, tag: NodeId): boolean {
  const { store, system } = writer.graph;
  return deleteListings(store, system[JOURNAL_DEFAULT_ROLES[granularity]], tag);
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

  const today = options?.todayIso ?? currentLocalIsoDate();
  const currentPeriod = findOrCreateJournalPart(writer, today, granularity);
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
  for (const tag of tags) {
    removeJournalDefaultTag(writer, granularity, tag);
    if ((templates(graph, host) ?? []).includes(tag)) {
      removeTemplate(writer, host, tag);
      syncDoneState(writer, host);
    }
  }
  return true;
}

export function applyJournalDefaults(writer: Writer, node: NodeId, granularity: JournalGranularity): void {
  const tags = readJournalDefaultTags(writer.graph, granularity).filter((tag) => eligible(writer.graph, tag));
  if (tags.length === 0) {
    return;
  }
  // Each creation uses its observed defaults. Concurrent creations merge through the normal tag
  // and field primitives, so an undo withdraws only that replica's contributions.
  for (const tag of tags) {
    addTemplate(writer, node, tag);
  }
  initialize(writer, node);
}

function eligible(graph: Graph, tag: NodeId): boolean {
  return !isSystemNode(graph.system, tag) && isSupertag(graph, tag);
}

function currentLocalIsoDate(): string {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
