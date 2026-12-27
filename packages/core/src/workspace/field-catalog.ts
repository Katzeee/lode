// Purpose: Enumerates live field definitions across Schema, supertag templates, optional fields, and local tuples.

import { nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { lists, occurrences } from "../graph/occurrences.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { isInTrash, isPresent, ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { compareIds } from "../graph/relations.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { isTupleType } from "../graph/tuples.ts";
import type { NodeId } from "../store/node-id.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";

export type FieldDefinitionScope = "published" | "template" | "optional" | "local";

export type FieldDefinitionCatalogEntry = Readonly<{
  node: NodeId;
  name: string;
  scope: FieldDefinitionScope;
  ownerTag?: NodeId;
  ownerTagName?: string;
}>;

/** Lists all live non-trashed field definitions with their ownership scope (Schema, template, optional, or local). */
export function readAllFieldDefinitions(graph: Graph): FieldDefinitionCatalogEntry[] {
  const { schema } = graph.system;
  const published: FieldDefinitionCatalogEntry[] = [];
  const seen = new Set<NodeId>();

  for (const { node } of occurrences(graph, schema)) {
    if (ownerOf(graph, node) === schema && isFieldDefinition(graph, node) && !seen.has(node)) {
      seen.add(node);
      published.push({ node, name: nameString(graph, node), scope: "published" });
    }
  }

  const locals: FieldDefinitionCatalogEntry[] = [];
  for (const node of graph.store.ownership.ids()) {
    if (
      seen.has(node) ||
      isSystemNode(graph.system, node) ||
      !isPresent(graph, node) ||
      isInTrash(graph, node) ||
      !isFieldDefinition(graph, node)
    ) {
      continue;
    }
    seen.add(node);
    const classified = classifyLocalField(graph, node);
    locals.push({ node, name: nameString(graph, node), ...classified });
  }
  locals.sort((a, b) => compareIds(a.node, b.node));
  return [...published, ...locals];
}

function classifyLocalField(
  graph: Graph,
  field: NodeId,
): Readonly<{ scope: Exclude<FieldDefinitionScope, "published">; ownerTag?: NodeId; ownerTagName?: string }> {
  const { schema } = graph.system;
  const owner = ownerOf(graph, field);
  if (owner === schema && lists(graph, schema, field)) {
    return { scope: "local" };
  }
  if (owner !== undefined && isTupleType(graph, owner) && tupleDefinitionRead(graph, owner) === field) {
    const tupleOwner = ownerOf(graph, owner);
    if (tupleOwner !== undefined && isPresent(graph, tupleOwner) && !isInTrash(graph, tupleOwner)) {
      if (isSupertag(graph, tupleOwner)) {
        return { scope: "template", ownerTag: tupleOwner, ownerTagName: nameString(graph, tupleOwner) };
      }
      if (isOptionalFieldsContainer(graph, tupleOwner)) {
        const tag = ownerOf(graph, tupleOwner);
        if (tag !== undefined && isPresent(graph, tag) && !isInTrash(graph, tag) && isSupertag(graph, tag)) {
          return { scope: "optional", ownerTag: tag, ownerTagName: nameString(graph, tag) };
        }
      }
    }
  }
  return { scope: "local" };
}
