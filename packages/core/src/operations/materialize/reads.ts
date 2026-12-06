// Purpose: Reads what a projection's copy is created with and the relations its copying follows, before the copying writes anything.

import type { Delta } from "loro-crdt";
import { nameOf } from "../../graph/content.ts";
import { searchQueryRead } from "../../graph/document-type.ts";
import type { Graph } from "../../graph/graph.ts";
import { descriptionRead, journalDateRead } from "../../graph/presence.ts";
import type { NodeId } from "../../store/node-id.ts";
import { clearedTags, type CreationFacts } from "../../store/facts.ts";
import { sharedViewRead } from "../../views/reads.ts";
import { isProjected, storedNode, type NodeAddress, type Projected } from "../../projection/address.ts";
import { associatedSubjectAt, holdersAt } from "../../projection/holders.ts";
import {
  childrenOf,
  definitionAt,
  inlineAt,
  inlineTargetAt,
  isMetanodeAt,
  kindAt,
  metanodeCandidatesAt,
  ownerAt,
} from "../../projection/readers.ts";

/** A holder the enumeration reader yields, with the subject its pair names. */
export type HolderRead = { holder: NodeAddress; subject: NodeAddress | undefined };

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
  readonly searchQuery: CreationFacts["searchQuery"];
  readonly sharedView: CreationFacts["sharedView"];
  readonly sourceId: NodeId;
  /** The copied name's runs, each mention with the address its target reads as when the name is mapped. */
  readonly name: readonly { run: Delta<string>; target?: NodeAddress }[];
  readonly definition: NodeAddress | undefined;
  readonly children: readonly NodeAddress[];
  readonly inline: readonly NodeAddress[];
  readonly holders: readonly HolderRead[];
  readonly metanodes: readonly NodeAddress[];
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
  const searchQuery = searchQueryRead(graph, stored);
  const sharedView = sharedViewRead(graph, stored);
  const clearedHost =
    kind === "tuple" &&
    definition !== undefined &&
    storedNode(definition) === graph.system.tags &&
    owner !== undefined &&
    isMetanodeAt(graph, owner)
      ? ownerAt(graph, owner)
      : undefined;
  const children = childrenOf(graph, address)
    .map((line) => line.node)
    .filter(
      (child) =>
        clearedHost === undefined || !clearedTags.isCleared(graph.store, storedNode(clearedHost), storedNode(child)),
    );
  return {
    address,
    owner,
    kind,
    description: descriptionRead(graph, stored),
    journalDate: journalDateRead(graph, stored),
    searchQuery,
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
  };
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
    searchQuery: reads.searchQuery,
    sharedView: reads.sharedView,
    sourceId: reads.sourceId,
    nameBase: name.length > 0 ? name : undefined,
  };
}
