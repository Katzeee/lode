// Purpose: Records pure document-type transitions (search, plain, and role kind assignment) cleanly in one place.

import { kindRead } from "../graph/document-type.ts";
import { isEmpty } from "../graph/emptiness.ts";
import type { SearchQuery } from "../search/query.ts";
import { kindEdits, searchEdits, sharedView } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { rawTagValues } from "../tags/fold.ts";
import { removeChild } from "./listing.ts";
import { addsTemplate } from "./tag-guards.ts";
import { addTemplate } from "./tags.ts";
import type { Writer } from "./writer.ts";

export function activateSearch(writer: Writer, node: NodeId, query: SearchQuery): void {
  const { command, graph } = writer;
  writer.touch(node);
  kindEdits.write(graph.store, node, command, { type: "search", generation: command });
  searchEdits.write(graph.store, node, command, command, query);
}

/**
 * Converts a search or URL node back to a plain node: clears its document type, shared view, and
 * observed tags in one undoable command.
 *
 * Intentional difference from the reference system: the reference system (`Z2e`) drops the host's
 * internal metanode into Trash and clears `_metaNodeId` because search expressions, views, and tags
 * all live inside that metanode pointer. In Lode, search queries and views are independent CRDT facts
 * and metanodes use deterministic derived ids under `LoroTree` ownership; retiring an internal metanode
 * into Trash via a shadow ownership table fights `LoroTree` and can hide a concurrent Supertag
 * conversion's role marker. Removing observed tag values directly keeps `LoroTree` and `metanodeTargets`
 * as single sources of truth, preserves concurrent Supertag markers, and still restores type, query,
 * view, and tags on Undo.
 */
export function clearDocumentType(writer: Writer, node: NodeId): void {
  const { command, graph } = writer;
  writer.touch(node);
  kindEdits.write(graph.store, node, command, { type: "plain" });
  sharedView.write(graph.store, node, command, null);
  // Remove observed non-empty tag values while keeping the application tuple attached so a concurrent
  // Supertag conversion writing into the same application keeps its marker visible after merge.
  for (const tag of rawTagValues(graph, node)) {
    if (isEmpty(graph, tag.node)) {
      continue;
    }
    const applications = new Set(tag.provenance.map((each) => each.application));
    for (const application of applications) {
      removeChild(writer, application, tag.node);
    }
  }
}

/**
 * Gives `node` the supertag role: nothing when it already holds it, is a search, or is a system node;
 * otherwise assigns `tagDef` when the node has no kind (keeping any existing non-search kind such as
 * `codeblock`), and adds the supertag marker to its tags. No initialization runs. Deleting the marker
 * value clears the role and keeps the kind.
 */
export function setSupertagRole(writer: Writer, node: NodeId): boolean {
  const { graph } = writer;
  const marker = graph.system.supertag;
  const kind = kindRead(graph, node);
  if (kind === "search" || !addsTemplate(graph, node, marker)) {
    return false;
  }
  // Even a retained kind records the transition on the causal frontier so a competing search defers.
  writer.touch(node);
  kindEdits.write(graph.store, node, writer.command, { type: "kind", kind: kind ?? "tagDef" });
  addTemplate(writer, node, marker);
  return true;
}
