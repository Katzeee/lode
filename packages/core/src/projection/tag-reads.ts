// Purpose: Reads tags and template sources at any real or projected address through the projection boundary.

import type { NodeId } from "../store/node-id.ts";
import { nameOf } from "../graph/content.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { nameLength } from "../store/text.ts";
import type { Graph } from "../graph/graph.ts";
import { hasSupertagRole, isNamedSupertag } from "../tags/roles.ts";
import { templateSources, type SourceOrder } from "../tags/sources.ts";
import { template, templates } from "../tags/templates.ts";
import { addressKey, isProjected, storedNode, type NodeAddress } from "./address.ts";
import { contextOf } from "./proxy.ts";
import { isFieldSlotProjection, throughBoundary } from "./readers.ts";
import { resolveAddress } from "./resolve.ts";

/**
 * The address's local templates: a projected node maps each of its source's local templates through
 * the projection boundary so internal supertags project while shared definitions stay real.
 */
export function templatesAt(graph: Graph, address: NodeAddress): NodeAddress[] | undefined {
  const values = rawTagValuesAt(graph, address);
  return values.length > 0 ? values : undefined;
}

/** The address's active local tag targets in deterministic order, mapped through each projection layer. */
export function rawTagValuesAt(graph: Graph, address: NodeAddress): NodeAddress[] {
  address = resolveAddress(graph, address);
  if (!isProjected(address)) {
    return templates(graph, address) ?? [];
  }
  if (isFieldSlotProjection(graph, address)) {
    return [];
  }
  const context = contextOf(address);
  return rawTagValuesAt(graph, address.source).map((tag) => throughBoundary(graph, context, tag));
}

/** The first template is read from the stored source unmapped, as the reference system reads it on a projection. */
export function templateAt(graph: Graph, address: NodeAddress): NodeId | undefined {
  address = resolveAddress(graph, address);
  return isFieldSlotProjection(graph, address) ? undefined : template(graph, storedNode(address));
}

/**
 * The tags the address shows as badges: local values that hold the supertag role and have a name,
 * minus system nodes, read through the projection for a projected node.
 */
export function tagBadgesAt(graph: Graph, address: NodeAddress): NodeAddress[] {
  address = resolveAddress(graph, address);
  return (templatesAt(graph, address) ?? []).filter(
    (tag) =>
      !(!isProjected(tag) && isSystemNode(graph.system, tag)) &&
      isSupertagAt(graph, tag) &&
      nameLength(nameOf(graph, storedNode(tag))) > 0,
  );
}

export function isSupertagAt(graph: Graph, address: NodeAddress): boolean {
  address = resolveAddress(graph, address);
  return hasSupertagRole(graph, storedNode(address), templatesAt(graph, address));
}

/** The field-definition role at an address: the first raw value is the field-definition system node. */
export function isFieldDefinitionAt(graph: Graph, address: NodeAddress): boolean {
  return templateAt(graph, address) === graph.system.fieldDefinition;
}

export function hasValidTemplateAt(graph: Graph, address: NodeAddress): boolean {
  address = resolveAddress(graph, address);
  const first = templateAt(graph, address);
  return first !== undefined && isNamedSupertag(graph, first);
}

/** Template sources as addresses: a tag the projection shows as a projection is walked as one. */
export function templateSourcesAt(graph: Graph, address: NodeAddress, order: SourceOrder): NodeAddress[] {
  address = resolveAddress(graph, address);
  return templateSources(address, order, {
    templatesOf: (node) => templatesAt(graph, node),
    key: addressKey,
    isSupertagMarker: (node) => node === graph.system.supertag,
  });
}
