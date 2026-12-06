// Purpose: Converts leaf nodes to search nodes in place, converts search/URL nodes back to plain, and edits search queries.

import { nameString, writableName } from "../graph/content.ts";
import { searchGenerationRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isInTrash } from "../graph/presence.ts";
import { isNavigationContainer, isSystemNode } from "../graph/system-nodes.ts";
import { endOf } from "../operations/command-guards.ts";
import { activateSearch, clearDocumentType } from "../operations/document-type.ts";
import { canEditName } from "../operations/guards.ts";
import type { Writer } from "../operations/writer.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines, showsProjectedRow } from "../projection/outline.ts";
import { childrenOf, definitionAt, kindAt, ownerAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt } from "../projection/tag-reads.ts";
import { sameSearchQuery, type SearchQuery } from "../search/query.ts";
import { searchQueryAt } from "../search/reads.ts";
import { readDocId } from "../store/doc-id.ts";
import { linkedWorkspaces, searchEdits } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { isSupertag } from "../tags/roles.ts";
import { nodeForWrite, type OccurrenceAddress } from "./address.ts";

/** A leaf can inherit template rows; its own structural children decide conversion eligibility. */
export function convertToSearch(
  writer: Writer,
  occurrence: OccurrenceAddress,
  query: SearchQuery,
  untitledName: string,
): NodeId | undefined {
  const { graph } = writer;
  const address = resolveAddress(graph, occurrence.node);
  const parent = resolveAddress(graph, occurrence.parent);
  if (
    !acceptsQuery(graph, query) ||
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
  activateSearch(writer, node, query);
  const title = nameString(graph, node);
  if (untitledName !== "" && (title === "" || (title === "?" && query.type === "empty"))) {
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

export function setSearchQuery(writer: Writer, address: NodeAddress, query: SearchQuery): boolean {
  const { graph } = writer;
  const current = searchQueryAt(graph, address);
  if (
    current === undefined ||
    !canEditSearchAt(graph, address) ||
    !acceptsQuery(graph, query) ||
    sameSearchQuery(current, query)
  ) {
    return false;
  }
  const node = nodeForWrite(writer, address);
  const generation = node === undefined ? undefined : searchGenerationRead(graph, node);
  if (node === undefined || generation === undefined) {
    return false;
  }
  writer.touch(node);
  searchEdits.write(graph.store, node, generation, writer.command, query);
  return true;
}

function canChangeToSearch(graph: Graph, address: NodeAddress): boolean {
  const kind = kindAt(graph, address);
  return (
    kind !== "search" &&
    kind !== "chat" &&
    kind !== "home" &&
    kind !== "journal" &&
    kind !== "journalPart" &&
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
    !isHomepageContainer(graph, node) &&
    !isInTrash(graph, node) &&
    (!isProjected(address) || showsProjectedRow(graph, address))
  );
}

function acceptsQuery(graph: Graph, query: SearchQuery): boolean {
  const localDoc = readDocId(graph.store.doc);
  const linked = (workspace: string) =>
    workspace === localDoc || linkedWorkspaces.read(graph.store, graph.system.root).includes(workspace as never);
  switch (query.type) {
    case "empty":
      return true;
    case "supertag":
      return query.tag.workspace === localDoc
        ? isSupertag(graph, query.tag.node) && !isInTrash(graph, query.tag.node)
        : linked(query.tag.workspace);
    case "childOf":
      return (
        query.parent === "context" ||
        (query.parent.workspace === localDoc
          ? graph.store.has(query.parent.node) && !isInTrash(graph, query.parent.node)
          : linked(query.parent.workspace))
      );
    case "ownedBy":
      return (
        query.owner === "context" ||
        (query.owner.workspace === localDoc
          ? graph.store.has(query.owner.node) && !isInTrash(graph, query.owner.node)
          : linked(query.owner.workspace))
      );
    case "and":
      return query.clauses.length > 0 && query.clauses.every((clause) => acceptsQuery(graph, clause));
  }
}
