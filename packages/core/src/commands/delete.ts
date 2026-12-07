// Purpose: Deletes an occurrence, where a reference loses only that occurrence and an original goes to Trash with its owned subtree, and deletes a node from its owner on its own page.

import { syncDoneState } from "../done/sync.ts";
import { lists } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { isTupleType } from "../graph/tuples.ts";
import { isProjected, type NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { canDeleteFromOwner, canDeleteOccurrence } from "../operations/command-guards.ts";
import { deleteMe } from "../operations/delete.ts";
import type { Writer } from "../operations/writer.ts";
import { occurrenceForWrite, type OccurrenceAddress } from "./address.ts";

/**
 * Removes a reference occurrence, or deletes an original, as `deleteMe` decides from ownership: an
 * original moves to the top of Trash and its owned subtree goes with it, every owner inside it kept,
 * while every other occurrence keeps naming the same node. Returns whether the occurrence is gone. A
 * parent that does not show the occurrence, and a stored deletion the stored rule refuses, are refused
 * before any materialization, so neither allocates a copy.
 */
export function deleteOccurrence(writer: Writer, at: OccurrenceAddress): boolean {
  if (!canDeleteOccurrence(writer.graph, at.node, at.parent)) {
    return false;
  }
  const occurrence = occurrenceForWrite(writer, at);
  if (occurrence === undefined || !lists(writer.graph, occurrence.parent, occurrence.node)) {
    return false;
  }
  const syncTarget = isTupleType(writer.graph, occurrence.parent) || isTupleType(writer.graph, occurrence.node);
  deleteMe(writer, occurrence.node, occurrence.parent);
  if (syncTarget) {
    syncDoneState(writer, occurrence.parent);
  }
  return !lists(writer.graph, occurrence.parent, occurrence.node);
}

/**
 * Deletes a node from its owner, as its own page does, which is how a holder is deleted directly: the
 * node moves to the top of Trash with its owned subtree, and the owner removes its listing when it has
 * one. Its relations stay, so a deleted holder stays associated and its alias still shows. Refused
 * before any write as `canDeleteFromOwner` decides. Returns whether the node is now in Trash.
 */
export function deleteFromOwner(writer: Writer, node: NodeAddress): boolean {
  const { graph } = writer;
  const subject = resolveAddress(graph, node);
  const owner = isProjected(subject) ? undefined : ownerOf(graph, subject);
  if (isProjected(subject) || owner === undefined || !canDeleteFromOwner(graph, subject)) {
    return false;
  }
  const syncTarget = isTupleType(graph, owner) || isTupleType(graph, subject);
  deleteMe(writer, subject, owner);
  if (syncTarget) {
    syncDoneState(writer, owner);
  }
  return ownerOf(graph, subject) === graph.system.trash;
}
