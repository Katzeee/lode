// Purpose: Deletes an occurrence: a reference loses only that occurrence, an original goes to Trash with its owned subtree.

import { lists } from "../graph/occurrences.ts";
import { canDeleteOccurrence } from "../operations/command-guards.ts";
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
  deleteMe(writer, occurrence.node, occurrence.parent);
  return !lists(writer.graph, occurrence.parent, occurrence.node);
}
