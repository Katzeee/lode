// Purpose: Reads what a projection's copy is created with and the relations its copying follows, before the copying writes anything.

import type { Delta } from "loro-crdt";
import { nameOf } from "../../graph/content.ts";
import { searchQueryRead } from "../../graph/document-type.ts";
import type { Graph } from "../../graph/graph.ts";
import { homepageContainerOf } from "../../graph/homepage.ts";
import { descriptionRead, journalDateRead } from "../../graph/presence.ts";
import type { SearchQuery } from "../../search/query.ts";
import { readDocId, type DocId } from "../../store/doc-id.ts";
import { clearedTags, type CreationFacts } from "../../store/facts.ts";
import { listingEntries } from "../../store/listings.ts";
import type { NodeId } from "../../store/node-id.ts";
import { isForeignTarget } from "../../store/reference.ts";
import { sharedViewRead } from "../../views/reads.ts";
import { isProjected, storedNode, type NodeAddress, type Projected } from "../../projection/address.ts";
import { associatedSubjectAt, holdersAt } from "../../projection/holders.ts";
import { contextOf, project } from "../../projection/proxy.ts";
import {
  childrenOf,
  definitionAt,
  inlineAt,
  inlineTargetAt,
  isMetanodeAt,
  kindAt,
  metanodeCandidatesAt,
  ownerAt,
  throughBoundary,
} from "../../projection/readers.ts";

/** A holder the enumeration reader yields, with the subject its pair names. */
export type HolderRead = { holder: NodeAddress; subject: NodeAddress | undefined };

/** A listed child to copy: either an addressable workspace node or a qualified cross-workspace tag target. */
export type ChildRead =
  { readonly kind: "node"; readonly address: NodeAddress } | { readonly kind: "foreign"; readonly target: NodeId };

type ProjectedTarget = { readonly workspace: DocId; readonly node: NodeAddress };

type ProjectedSearchQuery =
  | { readonly type: "empty" }
  | { readonly type: "supertag"; readonly tag: ProjectedTarget }
  | { readonly type: "childOf"; readonly parent: ProjectedTarget | "context" }
  | { readonly type: "ownedBy"; readonly owner: ProjectedTarget | "context" }
  | { readonly type: "and"; readonly clauses: readonly ProjectedSearchQuery[] };

/**
 * Everything one projection contributes to its copying, read on the state before the copying writes,
 * so a copy made meanwhile never changes what a projection of the same context reads: once the root's
 * copy exists, a projected owner chain would resolve to it and leave the boundary. Each address is
 * resolved again to the copies made so far when the copying reaches it.
 */
export type ProjectionReads = {
  readonly address: Projected;
  readonly owner: NodeAddress | undefined;
  readonly kind: CreationFacts["kind"];
  readonly description: string | undefined;
  readonly journalDate: CreationFacts["journalDate"];
  readonly searchQuery: ProjectedSearchQuery | undefined;
  readonly queryTargets: readonly NodeAddress[];
  readonly sharedView: CreationFacts["sharedView"];
  readonly sourceId: NodeId;
  /** The copied name's runs, each mention with the address its target reads as when the name is mapped. */
  readonly name: readonly { run: Delta<string>; target?: NodeAddress }[];
  readonly definition: NodeAddress | undefined;
  readonly children: readonly ChildRead[];
  readonly inline: readonly NodeAddress[];
  readonly holders: readonly HolderRead[];
  readonly metanodes: readonly NodeAddress[];
  readonly homepage: Projected | undefined;
};

/**
 * The reads of `address`, already resolved. The copied name is the source's effective name, read
 * through `nameOf` so reading never seeds it, and its mentions are mapped only when the node has inline
 * nodes: a tuple or chat name has none and stays raw, as in the reference system.
 */
export function readProjection(graph: Graph, address: Projected): ProjectionReads {
  const inline = inlineAt(graph, address);
  const source = address.source;
  const stored = storedNode(address);
  const owner = ownerAt(graph, address);
  const kind = kindAt(graph, address);
  const definition = definitionAt(graph, address);
  const rawQuery = searchQueryRead(graph, stored);
  const queryTargets: NodeAddress[] = [];
  const searchQuery = rawQuery === undefined ? undefined : projectQuery(graph, address, rawQuery, queryTargets);
  const sharedView = sharedViewRead(graph, stored);
  const clearedHost =
    kind === "tuple" &&
    definition !== undefined &&
    storedNode(definition) === graph.system.tags &&
    owner !== undefined &&
    isMetanodeAt(graph, owner)
      ? ownerAt(graph, owner)
      : undefined;
  const children = readChildren(graph, address, stored, clearedHost);
  const homepageContainer = homepageContainerOf(graph, stored);
  const projectedHomepage =
    homepageContainer === undefined ? undefined : project(graph, contextOf(address), homepageContainer);
  const homepage = projectedHomepage !== undefined && isProjected(projectedHomepage) ? projectedHomepage : undefined;
  return {
    address,
    owner,
    kind,
    description: descriptionRead(graph, stored),
    journalDate: journalDateRead(graph, stored),
    searchQuery,
    queryTargets,
    sharedView,
    sourceId: isProjected(source) ? storedNode(source) : source,
    name: nameOf(graph, stored).map((run) => {
      const ref = run.attributes?.ref;
      return inline.length > 0 && typeof ref === "string"
        ? { run, target: inlineTargetAt(graph, address, ref as NodeId) }
        : { run };
    }),
    definition,
    children,
    inline,
    holders: holdersAt(graph, address).map((holder) => ({ holder, subject: associatedSubjectAt(graph, holder) })),
    metanodes: metanodeCandidatesAt(graph, address),
    homepage,
  };
}

/** Preserves interleaved local and cross-workspace tag entries on tag-application tuples while skipping cleared tags. */
function readChildren(
  graph: Graph,
  address: Projected,
  stored: NodeId,
  clearedHost: NodeAddress | undefined,
): ChildRead[] {
  const localLines = childrenOf(graph, address);
  if (clearedHost === undefined) {
    return localLines.map((line) => ({ kind: "node", address: line.node }));
  }
  const hostId = storedNode(clearedHost);
  const localById = new Map<NodeId, NodeAddress>();
  for (const line of localLines) {
    localById.set(storedNode(line.node), line.node);
  }
  const result: ChildRead[] = [];
  const seen = new Set<NodeId>();
  for (const entry of listingEntries(graph.store, stored)) {
    if (seen.has(entry) || clearedTags.isCleared(graph.store, hostId, stored, entry)) {
      continue;
    }
    if (isForeignTarget(entry)) {
      seen.add(entry);
      result.push({ kind: "foreign", target: entry });
      continue;
    }
    const local = localById.get(entry);
    if (local !== undefined) {
      seen.add(entry);
      result.push({ kind: "node", address: local });
    }
  }
  return result;
}

/**
 * The creation facts of the copy `id`, each address named by `idOf`: a stored node by itself, a
 * projection by the copy id its copying reserved for it. The name becomes `nameBase`, never text,
 * because replicas creating one copy concurrently would each insert it into the shared text.
 */
export function creationFacts(
  reads: ProjectionReads,
  id: NodeId,
  idOf: (address: NodeAddress) => NodeId,
  queryIdOf: (address: NodeAddress) => NodeId = idOf,
): CreationFacts {
  const name = reads.name.map(({ run, target }): Delta<string> =>
    target === undefined ? run : { insert: run.insert ?? "", attributes: { ...run.attributes, ref: idOf(target) } },
  );
  return {
    id,
    kind: reads.kind,
    tupleDefinitionId: reads.definition === undefined ? undefined : idOf(reads.definition),
    description: reads.description,
    journalDate: reads.journalDate,
    searchQuery: reads.searchQuery === undefined ? undefined : materializeQuery(reads.searchQuery, queryIdOf),
    sharedView: reads.sharedView,
    sourceId: reads.sourceId,
    nameBase: name.length > 0 ? name : undefined,
  };
}

function projectTarget(
  graph: Graph,
  address: Projected,
  target: { readonly workspace: DocId; readonly node: NodeId },
  collected: NodeAddress[],
): ProjectedTarget {
  const localDoc = readDocId(graph.store.doc);
  if (target.workspace !== localDoc) {
    return target;
  }
  const mapped = throughBoundary(graph, contextOf(address), target.node);
  if (isProjected(mapped)) {
    collected.push(mapped);
  }
  return { workspace: target.workspace, node: mapped };
}

function projectQuery(
  graph: Graph,
  address: Projected,
  query: SearchQuery,
  collected: NodeAddress[],
): ProjectedSearchQuery {
  switch (query.type) {
    case "empty":
      return query;
    case "supertag":
      return { type: "supertag", tag: projectTarget(graph, address, query.tag, collected) };
    case "childOf":
      return {
        type: "childOf",
        parent: query.parent === "context" ? "context" : projectTarget(graph, address, query.parent, collected),
      };
    case "ownedBy":
      return {
        type: "ownedBy",
        owner: query.owner === "context" ? "context" : projectTarget(graph, address, query.owner, collected),
      };
    case "and":
      return { type: "and", clauses: query.clauses.map((clause) => projectQuery(graph, address, clause, collected)) };
  }
}

function materializeQuery(query: ProjectedSearchQuery, idOf: (address: NodeAddress) => NodeId): SearchQuery {
  switch (query.type) {
    case "empty":
      return query;
    case "supertag":
      return { type: "supertag", tag: { workspace: query.tag.workspace, node: idOf(query.tag.node) } };
    case "childOf":
      return {
        type: "childOf",
        parent:
          query.parent === "context" ? "context" : { workspace: query.parent.workspace, node: idOf(query.parent.node) },
      };
    case "ownedBy":
      return {
        type: "ownedBy",
        owner:
          query.owner === "context" ? "context" : { workspace: query.owner.workspace, node: idOf(query.owner.node) },
      };
    case "and":
      return { type: "and", clauses: query.clauses.map((clause) => materializeQuery(clause, idOf)) };
  }
}
