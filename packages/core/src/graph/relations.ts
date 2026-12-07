// Purpose: Reads the live association relation records of a host, the single definition of relation liveness.

import { relationRecords } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import type { RelationRecord } from "../store/relations.ts";
import { graphOf, type Graph } from "./graph.ts";
import { isPresent } from "./presence.ts";

export type AssocRecord = RelationRecord;

/**
 * A record is live when its host and its holder are both present. A relation from or to an undone
 * creation therefore reads as cleared, without rewriting the record, so Redo needs no rewrite either.
 * An association's subject is only named, never read, so a record may name a subject this replica has
 * not allocated.
 */
export function isLive(graph: Graph, host: NodeId, record: RelationRecord): boolean {
  return isPresent(graph, host) && isPresent(graph, record.holder);
}

export function liveRecords(graph: Graph, host: NodeId): RelationRecord[] {
  const target = graphOf(graph, host);
  return relationRecords.read(target.store, host).filter((record) => isLive(target, host, record));
}

export function liveAssocRecords(graph: Graph, host: NodeId): AssocRecord[] {
  return liveRecords(graph, host);
}

/**
 * The candidate order of NodeIds: where concurrent records leave several effective holders or pairs,
 * the smallest wins, so replicas agree without coordination.
 */
export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
