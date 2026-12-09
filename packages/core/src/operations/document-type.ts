// Purpose: Records pure document-type transitions (search, plain, and role kind assignment) cleanly in one place.

import { kindRead } from "../graph/document-type.ts";
import type { SearchClauseSpec } from "../search/query.ts";
import {
  clearDoneStateMapping,
  doneStateMapping,
  kindEdits,
  personalView,
  sharedView,
  showCheckbox,
  tableFieldDefaults,
  tagEntries,
} from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { replaceSearchExpressionClauses } from "./search-expression.ts";
import { addsTemplate } from "./tag-guards.ts";
import { addTemplate } from "./tags.ts";
import type { Writer } from "./writer.ts";

export function activateSearch(writer: Writer, node: NodeId, clauses: readonly SearchClauseSpec[] = []): void {
  const { command, graph } = writer;
  writer.touch(node);
  kindEdits.write(graph.store, node, command, { type: "search", generation: command });
  replaceSearchExpressionClauses(writer, node, clauses, command, { initial: true });
}

/**
 * Drops only the node's search expression / search document type while keeping its independent
 * views, tags, checkbox display, and done mappings intact (matching the reference system's
 * `deleteSearchExpression` used when deleting a live search that owns child nodes).
 */
export function clearSearchExpression(writer: Writer, node: NodeId): void {
  writer.touch(node);
  kindEdits.write(writer.graph.store, node, writer.command, { type: "plain" });
}

/**
 * Converts a search or URL node back to a plain node: clears its document type, shared and personal
 * views, own checkbox/done-mapping config, and all observed tags in one undoable command, while
 * keeping the node's own completion state (`doneState`), matching the reference system (`Z2e`).
 *
 * Intentional difference from the reference system: the reference system (`Z2e`) drops the host's
 * internal metanode into Trash and clears `_metaNodeId` because search expressions, views,
 * checkbox/mapping settings, and tags all live inside that metanode pointer while `_done` stays on
 * the node. In Lode, these are independent CRDT-native facts on the host; clearing them directly
 * keeps concurrent clears independently undoable and restores all cleared facts on Undo without
 * introducing a Trash-owned metanode.
 */
export function clearDocumentType(writer: Writer, node: NodeId): void {
  const { command, graph } = writer;
  const { store } = graph;
  writer.touch(node);
  kindEdits.write(store, node, command, { type: "plain" });
  sharedView.write(store, node, command, null);
  personalView.clearAll(store, node, command);
  showCheckbox.write(store, node, command, null);
  doneStateMapping.write(store, node, command, null);
  clearDoneStateMapping.write(store, node, command, null);
  tableFieldDefaults.clearObserved(store, node, command);
  tagEntries.clearObserved(store, node, command);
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
