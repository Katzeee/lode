// Purpose: Reads what a projection's copy is created with and the relations its copying follows, before the copying writes anything.

import type { Delta } from "loro-crdt";
import { nameOf } from "../../graph/content.ts";
import { searchQueryRead } from "../../graph/document-type.ts";
import { graphOf, type Graph } from "../../graph/graph.ts";
import { homepageContainerOf } from "../../graph/homepage.ts";
import { descriptionRead, journalDateRead } from "../../graph/presence.ts";
import { readDocId } from "../../store/doc-id.ts";
import type { CreationFacts } from "../../store/facts.ts";
import type { NodeId } from "../../store/node-id.ts";
import { activeTags } from "../../tags/templates.ts";
import { sharedViewRead, tableFieldDefaultEntriesRead } from "../../views/reads.ts";
import { isProjected, storedNode, type NodeAddress, type Projected } from "../../projection/address.ts";
import { associatedSubjectAt, holdersAt } from "../../projection/holders.ts";
import { contextOf, project } from "../../projection/proxy.ts";
import {
  childrenOf,
  definitionAt,
  inlineAt,
  inlineTargetAt,
  kindAt,
  ownerAt,
  throughBoundary,
} from "../../projection/readers.ts";
import {
  materializeQuery,
  materializeViewConfig,
  projectQuery,
  projectViewConfig,
  type ProjectedSearchQuery,
  type ProjectedTarget,
  type ProjectedViewConfig,
} from "./remap.ts";

/** A holder the enumeration reader yields, with the subject its pair names. */
export type HolderRead = { holder: NodeAddress; subject: NodeAddress | undefined };

/** A projected tag entry preserving its source's stable entry id and Lamport order across copies. */
export type ProjectedTagEntry = {
  readonly entryId: string;
  readonly target: ProjectedTarget;
  readonly order: number;
};

/** A projected table field default preserving its source's stable entry id and Lamport order across copies. */
export type ProjectedTableFieldDefault = {
  readonly entryId: string;
  readonly field: NodeAddress;
  readonly order: number;
};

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
  readonly sharedView: ProjectedViewConfig | undefined;
  readonly tableFieldDefaults: readonly ProjectedTableFieldDefault[];
  readonly remappedTargets: readonly NodeAddress[];
  readonly sourceId: NodeId;
  /** The copied name's runs, each mention with the address its target reads as when the name is mapped. */
  readonly name: readonly { run: Delta<string>; target?: NodeAddress }[];
  readonly definition: NodeAddress | undefined;
  readonly children: readonly NodeAddress[];
  readonly inline: readonly NodeAddress[];
  readonly holders: readonly HolderRead[];
  readonly tags: readonly ProjectedTagEntry[];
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
  const rawView = sharedViewRead(graph, stored);
  const rawFieldDefaults = tableFieldDefaultEntriesRead(graph, stored);
  const remappedTargets: NodeAddress[] = [];
  const searchQuery = rawQuery === undefined ? undefined : projectQuery(graph, address, rawQuery, remappedTargets);
  const sharedView = rawView === undefined ? undefined : projectViewConfig(graph, address, rawView, remappedTargets);
  const tableFieldDefaults = rawFieldDefaults.map((entry): ProjectedTableFieldDefault => {
    const mapped = throughBoundary(graph, contextOf(address), entry.field);
    if (isProjected(mapped)) {
      remappedTargets.push(mapped);
    }
    return { entryId: entry.entryId, field: mapped, order: entry.order };
  });
  const children = childrenOf(graph, address).map((line) => line.node);
  const tags = projectedTagEntries(graph, address);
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
    sharedView,
    tableFieldDefaults,
    remappedTargets,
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
    tags,
    homepage,
  };
}

/** Projects local tag targets through every nested projection layer while preserving source entry ids and order. */
function projectedTagEntries(graph: Graph, address: NodeAddress): ProjectedTagEntry[] {
  if (!isProjected(address)) {
    return activeTags(graph, address);
  }
  const localDoc = readDocId(graph.store.doc);
  const sourceDoc = readDocId(graphOf(graph, storedNode(address.source)).store.doc);
  const context = contextOf(address);
  return projectedTagEntries(graph, address.source).map((entry) => {
    if (entry.target.workspace !== sourceDoc) {
      return entry;
    }
    const mappedNode = throughBoundary(graph, context, entry.target.node);
    const targetWorkspace = isProjected(mappedNode) ? (localDoc ?? entry.target.workspace) : entry.target.workspace;
    return {
      entryId: entry.entryId,
      target: { workspace: targetWorkspace, node: mappedNode },
      order: entry.order,
    };
  });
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
  softIdOf: (address: NodeAddress) => NodeId = idOf,
): CreationFacts {
  const name = reads.name.map(({ run, target }): Delta<string> =>
    target === undefined ? run : { insert: run.insert ?? "", attributes: { ...run.attributes, ref: idOf(target) } },
  );
  const tags = reads.tags.map((entry) => ({
    entryId: entry.entryId,
    target: { workspace: entry.target.workspace, node: idOf(entry.target.node) },
    order: entry.order,
  }));
  const tableFieldDefaults = reads.tableFieldDefaults.map((entry) => ({
    entryId: entry.entryId,
    field: softIdOf(entry.field),
    order: entry.order,
  }));
  return {
    id,
    kind: reads.kind,
    tupleDefinitionId: reads.definition === undefined ? undefined : idOf(reads.definition),
    description: reads.description,
    journalDate: reads.journalDate,
    searchQuery: reads.searchQuery === undefined ? undefined : materializeQuery(reads.searchQuery, softIdOf),
    sharedView: reads.sharedView === undefined ? undefined : materializeViewConfig(reads.sharedView, softIdOf),
    tableFieldDefaults: tableFieldDefaults.length > 0 ? tableFieldDefaults : undefined,
    tags: tags.length > 0 ? tags : undefined,
    sourceId: reads.sourceId,
    nameBase: name.length > 0 ? name : undefined,
  };
}
