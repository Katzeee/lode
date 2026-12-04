// Purpose: Reads association holders at any address, each reader yielding what the projection shows.

import { associatedSubjects, effectiveHolder, effectivePair } from "../graph/associations.ts";
import { hasName } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "./address.ts";
import { contextOf, project } from "./proxy.ts";
import { childrenOf, inlineAt, throughBoundary } from "./readers.ts";
import { resolveAddress } from "./resolve.ts";

/**
 * Direct lookup of the holder for one subject. On a projected host a projected subject is read as its
 * source, and the source's holder is projected with no boundary test.
 */
export function holderAt(graph: Graph, host: NodeAddress, subject: NodeAddress): NodeAddress | undefined {
  host = resolveAddress(graph, host);
  subject = resolveAddress(graph, subject);
  if (!isProjected(host)) {
    return isProjected(subject) ? undefined : effectiveHolder(graph, host, subject);
  }
  const holder = holderAt(graph, host.source, isProjected(subject) ? subject.source : subject);
  return holder === undefined ? undefined : project(graph, contextOf(host), holder);
}

/** Whether the host shows the subject as a listed reference or a mention, where an alias can apply. */
export function isReferenceOrMentionAt(graph: Graph, host: NodeAddress, subject: NodeAddress): boolean {
  const context = resolveAddress(graph, host);
  const target = resolveAddress(graph, subject);
  return (
    childrenOf(graph, context).some((line) => line.link === "reference" && sameAddress(line.node, target)) ||
    inlineAt(graph, context).some((each) => sameAddress(each, target))
  );
}

/** The association whose name supplies a caption where the caller already knows there is a mention. */
export function namedAssociationAt(graph: Graph, host: NodeAddress, subject: NodeAddress): NodeAddress | undefined {
  const holder = holderAt(graph, host, subject);
  return holder !== undefined && hasName(graph, storedNode(holder)) ? holder : undefined;
}

/** The alias shown by an occurrence of a subject in its host's context. */
export function namedHolderAt(graph: Graph, host: NodeAddress, subject: NodeAddress): NodeAddress | undefined {
  const holder = namedAssociationAt(graph, host, subject);
  return holder !== undefined && isReferenceOrMentionAt(graph, host, subject) ? holder : undefined;
}

/**
 * Enumeration of a host's holders, which materialization follows. On a projected host a holder inside
 * the boundary is projected and any other is the source's holder as it is.
 */
export function holdersAt(graph: Graph, host: NodeAddress): NodeAddress[] {
  host = resolveAddress(graph, host);
  if (!isProjected(host)) {
    return associatedSubjects(graph, host).flatMap((subject) => effectiveHolder(graph, host, subject) ?? []);
  }
  const context = contextOf(host);
  return holdersAt(graph, host.source).map((holder) => throughBoundary(graph, context, holder));
}

/**
 * The subject a holder serves. A projected holder's subject is mapped by the boundary; a real holder
 * keeps its real subject, even when that subject has a copy elsewhere.
 */
export function associatedSubjectAt(graph: Graph, holder: NodeAddress): NodeAddress | undefined {
  holder = resolveAddress(graph, holder);
  if (!isProjected(holder)) {
    return effectivePair(graph, holder)?.subject;
  }
  const subject = associatedSubjectAt(graph, holder.source);
  return subject === undefined ? undefined : throughBoundary(graph, contextOf(holder), subject);
}
