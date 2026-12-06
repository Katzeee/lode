// Purpose: Reads tags and template sources at any address; a projected node's tag reads go through its projected metanode.

import type { NodeId } from "../store/node-id.ts";
import { clearedTags } from "../store/facts.ts";
import { nameOf } from "../graph/content.ts";
import { isEmpty } from "../graph/emptiness.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { nameLength } from "../store/text.ts";
import type { Graph } from "../graph/graph.ts";
import { foldApplications, rawTagValues } from "../tags/fold.ts";
import { hasSupertagRole, isNamedSupertag } from "../tags/roles.ts";
import { templateSources, type SourceOrder } from "../tags/sources.ts";
import { template, templates } from "../tags/templates.ts";
import { addressKey, isProjected, sameAddress, storedNode, type NodeAddress } from "./address.ts";
import { childrenOf, definitionAt, isMetanodeAt, kindAt, metanodeCandidatesAt, type Line } from "./readers.ts";
import { resolveAddress } from "./resolve.ts";

/**
 * The address's templates. A real node reads its own fold. A projected node reads through its
 * projected metanodes: a metanode's template is the metanode template, otherwise its raw tag values,
 * already projected where the boundary says.
 */
export function templatesAt(graph: Graph, address: NodeAddress): NodeAddress[] | undefined {
  address = resolveAddress(graph, address);
  if (!isProjected(address)) {
    return templates(graph, address);
  }
  if (isMetanodeAt(graph, address)) {
    return [graph.system.metaTemplate];
  }
  const values = rawTagValuesAt(graph, address);
  return values.length > 0 ? values : undefined;
}

/**
 * The address's raw tag values, unfiltered and in fold order: what the tag primitives add to and remove
 * from, whatever the node is. A projected node reads the applications its valid metanode candidates
 * list.
 */
export function rawTagValuesAt(graph: Graph, address: NodeAddress): NodeAddress[] {
  address = resolveAddress(graph, address);
  if (!isProjected(address)) {
    return rawTagValues(graph, address).map((value) => value.node);
  }
  const applications = metanodeCandidatesAt(graph, address).flatMap((metanode) =>
    childrenOf(graph, metanode)
      .map((line) => line.node)
      // Nominal, not structural: an application with no value is still the fold's seed.
      .filter((child) => kindAt(graph, child) === "tuple" && definitionAt(graph, child) === graph.system.tags),
  );
  const host = storedNode(address);
  const lists = applications.flatMap((application) => {
    const appId = storedNode(application);
    const values = childrenOf(graph, application).filter(
      (line) => !clearedTags.isCleared(graph.store, host, appId, storedNode(line.node)),
    );
    return values.length === 0 && clearedTags.hasApplicationClears(graph.store, host, appId) ? [] : [values];
  });
  return foldApplications<Line>(lists, {
    same: (a, b) => sameAddress(a.node, b.node),
    isReference: (line) => line.link === "reference",
    isEmpty: (line) => isEmpty(graph, storedNode(line.node)),
  }).map((group) => group[0]!.node);
}

/** The first template is read from the stored source unmapped, as the reference system reads it on a projection. */
export function templateAt(graph: Graph, address: NodeAddress): NodeId | undefined {
  address = resolveAddress(graph, address);
  return template(graph, storedNode(address));
}

/**
 * The tags the address shows as badges: raw values that hold the supertag role and have a name, minus
 * system nodes (the supertag and field-definition markers among them; the workspace containers are not
 * system nodes), read through the projection for a projected node. The reference system also shows
 * values not yet loaded; 0.1 reads a fully loaded graph, so that branch is a loading boundary, not a
 * rule here.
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
