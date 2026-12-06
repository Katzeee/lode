// Purpose: Encodes association relations as record keys that name the asserting command.

import type { CommandId } from "./command-id.ts";
import type { NodeId } from "./node-id.ts";

/**
 * An association relation a host holds between `holder` and `subject`. Storage retains competing
 * records; graph readers select one effective holder per subject.
 */
export type Relation = { type: "assoc"; subject: NodeId; holder: NodeId };

export type RelationRecord = Relation & { key: string; command: CommandId };

const SEPARATOR = "|";

/** A record's key, `assoc|S|H|cmd`: fresh for each asserting command. */
export function relationKey(relation: Relation, command: CommandId): string {
  return ["assoc", relation.subject, relation.holder, command].join(SEPARATOR);
}

/** The record a map key encodes, or undefined for a key that is not a relation record. */
export function parseRelationKey(key: string): RelationRecord | undefined {
  const parts = key.split(SEPARATOR);
  if (parts[0] === "assoc" && parts.length === 4) {
    const [, subject, holder, command] = parts as [string, NodeId, NodeId, CommandId];
    return { type: "assoc", subject, holder, key, command };
  }
  return undefined;
}

export function sameRelation(a: Relation, b: Relation): boolean {
  return a.subject === b.subject && a.holder === b.holder;
}
