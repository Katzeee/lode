// Purpose: Encodes metanode and association relations as record keys that name the asserting command.

import type { CommandId } from "./command-id.ts";
import type { NodeId } from "./node-id.ts";

/**
 * A relation a host holds: its metanode pointer, or its association of `holder` with `subject`.
 * Storage retains competing records; graph readers select one effective metanode and one holder
 * per subject.
 */
export type Relation = { type: "meta"; target: NodeId } | { type: "assoc"; subject: NodeId; holder: NodeId };

export type RelationRecord = Relation & { key: string; command: CommandId };

const SEPARATOR = "|";

/** A record's key, `meta|M|cmd` or `assoc|S|H|cmd`: fresh for each asserting command. */
export function relationKey(relation: Relation, command: CommandId): string {
  const parts = relation.type === "meta" ? ["meta", relation.target] : ["assoc", relation.subject, relation.holder];
  return [...parts, command].join(SEPARATOR);
}

/** The record a map key encodes, or undefined for a key that is not a relation record. */
export function parseRelationKey(key: string): RelationRecord | undefined {
  const parts = key.split(SEPARATOR);
  if (parts[0] === "meta" && parts.length === 3) {
    return { type: "meta", target: parts[1] as NodeId, key, command: parts[2] as CommandId };
  }
  if (parts[0] === "assoc" && parts.length === 4) {
    const [, subject, holder, command] = parts as [string, NodeId, NodeId, CommandId];
    return { type: "assoc", subject, holder, key, command };
  }
  return undefined;
}

export function sameRelation(a: Relation, b: Relation): boolean {
  return a.type === "meta"
    ? b.type === "meta" && a.target === b.target
    : b.type === "assoc" && a.subject === b.subject && a.holder === b.holder;
}
