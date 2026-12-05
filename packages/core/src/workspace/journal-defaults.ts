// Purpose: Stores journal defaults as ordered workspace references and applies them only during date creation.

import type { Graph } from "../graph/graph.ts";
import { isSystemNode, JOURNAL_DEFAULT_ROLES } from "../graph/system-nodes.ts";
import type { JournalGranularity } from "../journal/date.ts";
import { initialize } from "../operations/materialize/initialize.ts";
import { addTemplate } from "../operations/tags.ts";
import type { Writer } from "../operations/writer.ts";
import { deleteListings, insertListing, listingEntries } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";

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
