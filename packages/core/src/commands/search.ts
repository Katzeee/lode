// Purpose: Converts leaf nodes to search nodes in place, converts search/URL nodes back to plain, and edits CRDT-native graph search expressions.

import { nameString, writableName } from "../graph/content.ts";
import { searchGenerationRead } from "../graph/document-type.ts";
import { isFieldConfigContainer } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash } from "../graph/presence.ts";
import { isSearchExpressionContainer } from "../graph/search-expression.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { endOf } from "../operations/command-guards.ts";
import { activateSearch, clearDocumentType } from "../operations/document-type.ts";
import { canEditName, isLockedSettingsNode } from "../operations/guards.ts";
import {
  acceptsSearchClauses,
  appendClauseNode,
  ensureSearchExpressionContainer,
  replaceSearchExpressionClauses,
} from "../operations/search-expression.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines, showsProjectedRow } from "../projection/outline.ts";
import { childrenOf, definitionAt, kindAt, ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { matchesSearchExpressionSpec } from "../search/match-spec.ts";
import type { SearchClauseSpec } from "../search/query.ts";
import { isSearchAt } from "../search/reads.ts";
import type { NodeId } from "../store/node-id.ts";
import { nodeForWrite, type OccurrenceAddress } from "./address.ts";

/** A leaf can inherit template rows; its own structural children decide conversion eligibility. */
export function convertToSearch(
  writer: Writer,
  occurrence: OccurrenceAddress,
  clauses: readonly SearchClauseSpec[] = [],
  untitledName = "",
): NodeId | undefined {
  const { graph } = writer;
  const address = resolveAddress(graph, occurrence.node);
  const parent = resolveAddress(graph, occurrence.parent);
  if (
    !acceptsSearchClauses(graph, clauses) ||
    !canEditName(graph, endOf(address)) ||
    !canEditSearchAt(graph, address) ||
    !canChangeToSearch(graph, address) ||
    !sameAddress(ownerAt(graph, address), parent) ||
    !outlineLines(graph, parent).some((line) => sameAddress(line.node, address)) ||
    childrenOf(graph, address).length > 0
  ) {
    return undefined;
  }
  const node = nodeForWrite(writer, address);
  if (node === undefined) {
    return undefined;
  }
  activateSearch(writer, node, clauses);
  const title = nameString(graph, node);
  if (untitledName !== "" && (title === "" || (title === "?" && clauses.length === 0))) {
    const name = writableName(graph, node);
    name.delete(0, name.length);
    name.insert(0, untitledName);
  }
  return node;
}

/** Drops the document type, shared view, and observed tags as one undoable command. Original identity stays. */
export function convertToPlainNode(writer: Writer, address: NodeAddress): boolean {
  const { graph } = writer;
  const kind = kindAt(graph, address);
  if ((kind !== "search" && kind !== "url") || !canEditSearchAt(graph, address)) {
    return false;
  }
  const node = nodeForWrite(writer, address);
  if (node === undefined) {
    return false;
  }
  clearDocumentType(writer, node);
  return true;
}

/** Ensures a search node's active derived expression container exists so outline commands can edit clauses directly. */
export function ensureSearchExpression(writer: Writer, address: NodeAddress): NodeId | undefined {
  const { graph } = writer;
  if (!isSearchAt(graph, address) || !canEditSearchAt(graph, address)) {
    return undefined;
  }
  const node = nodeForWrite(writer, address);
  return node === undefined ? undefined : ensureSearchExpressionContainer(writer, node);
}

/** Replaces a search node's expression clauses with `clauses` compiled into real graph nodes and tuples. */
export function setSearchExpression(
  writer: Writer,
  address: NodeAddress,
  clauses: readonly SearchClauseSpec[],
): boolean {
  const { graph } = writer;
  const resolved = resolveAddress(graph, address);
  if (
    !isSearchAt(graph, resolved) ||
    !canEditSearchAt(graph, resolved) ||
    !acceptsSearchClauses(graph, clauses) ||
    matchesSearchExpressionSpec(graph, storedNode(resolved), clauses)
  ) {
    return false;
  }
  const node = nodeForWrite(writer, resolved);
  const generation = node === undefined ? undefined : searchGenerationRead(graph, node);
  return node === undefined || generation === undefined
    ? false
    : replaceSearchExpressionClauses(writer, node, clauses, generation) !== undefined;
}

/** Appends one search clause to a search node's expression container so concurrent appends merge per clause. */
export function appendSearchClause(writer: Writer, address: NodeAddress, clause: SearchClauseSpec): NodeId | undefined {
  const { graph } = writer;
  if (!isSearchAt(graph, address) || !canEditSearchAt(graph, address) || !acceptsSearchClauses(graph, [clause])) {
    return undefined;
  }
  const node = nodeForWrite(writer, address);
  const generation = node === undefined ? undefined : searchGenerationRead(graph, node);
  if (node === undefined || generation === undefined) {
    return undefined;
  }
  const container = ensureSearchExpressionContainer(writer, node, generation);
  return container === undefined ? undefined : appendClauseNode(writer, container, clause);
}

function canChangeToSearch(graph: Graph, address: NodeAddress): boolean {
  const kind = kindAt(graph, address);
  return (
    kind !== "search" &&
    kind !== "chat" &&
    kind !== "home" &&
    kind !== "journal" &&
    kind !== "journalPart" &&
    kind !== "settings" &&
    kind !== "settingsSection" &&
    !(kind === "tuple" && definitionAt(graph, address) !== undefined) &&
    !isSupertagAt(graph, address) &&
    !isFieldDefinitionAt(graph, address)
  );
}

function canEditSearchAt(graph: Graph, address: NodeAddress): boolean {
  address = resolveAddress(graph, address);
  const node = storedNode(address);
  return (
    !isSystemNode(graph.system, node) &&
    !isNavigationContainer(graph.system, node) &&
    !isLockedSettingsNode(graph, node) &&
    !isHomepageContainer(graph, node) &&
    !isOptionalFieldsContainer(graph, node) &&
    !isFieldConfigContainer(graph, node) &&
    !isSearchExpressionContainer(graph, node) &&
    !isInTrash(graph, node) &&
    (!isProjected(address) || showsProjectedRow(graph, address))
  );
}
