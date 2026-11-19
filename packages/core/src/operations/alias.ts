// Purpose: Sets and removes a host's alias of a subject, the name of the pair's holder.

import { candidateHolders, effectiveHolder } from "../graph/associations.ts";
import { hasName, nameOf, writableName } from "../graph/content.ts";
import { holderIsEmpty } from "../graph/emptiness.ts";
import { newNodeId, type NodeId } from "../store/node-id.ts";
import { nameLength } from "../store/text.ts";
import { canAssociate, writesAlias } from "./alias-guards.ts";
import { dissociate } from "./associations.ts";
import type { Writer } from "./writer.ts";

/**
 * Names the pair's effective holder `text`, creating the holder when the pair has none: a new node of
 * kind `associatedData`, owned by the host and not listed, with a fresh record in its allocation. An
 * existing holder is renamed where it is, in Trash or owned elsewhere, and is neither re-owned nor taken
 * out of Trash. A system host, and a holder already named `text`, write nothing. Returns the holder.
 */
export function setAliasAt(writer: Writer, host: NodeId, subject: NodeId, text: string): NodeId | undefined {
  const { graph } = writer;
  if (!canAssociate(graph, host)) {
    return undefined;
  }
  const existing = effectiveHolder(graph, host, subject);
  if (!writesAlias(graph, host, subject, text)) {
    return existing;
  }
  const holder = existing ?? newNodeId();
  if (existing === undefined) {
    writer.create(
      [{ id: holder, parent: host, listed: false, kind: "associatedData" }],
      [{ host, relation: { type: "assoc", subject, holder } }],
    );
  }
  writer.touch(holder);
  const name = writableName(graph, holder);
  const length = nameLength(nameOf(graph, holder));
  name.applyDelta(length === 0 ? [{ insert: text }] : [{ delete: length }, { insert: text }]);
  return holder;
}

/**
 * Removes the pair's alias over every live holder the command observes, so an alias a concurrent first
 * Set alias left on another holder cannot show instead: each holder's name is cleared, and each holder
 * left empty is dissociated, to the top of Trash when the host owns it. A holder with other content keeps
 * it and stays associated.
 *
 * Intentional difference from the reference system: its removal clears only the holder its direct getter
 * yields, which on a projected host is a projection whose write never reaches the real holder, so a first
 * Remove alias only transfers the holder and a second one clears it. Lode's command materializes the host
 * first and acts here on the real holders, in one command.
 */
export function removeAliasAt(writer: Writer, host: NodeId, subject: NodeId): void {
  const { graph } = writer;
  for (const holder of candidateHolders(graph, host, subject)) {
    if (hasName(graph, holder)) {
      writer.touch(holder);
      writableName(graph, holder).applyDelta([{ delete: nameLength(nameOf(graph, holder)) }]);
    }
    if (holderIsEmpty(graph, holder)) {
      dissociate(writer, host, subject, holder);
    }
  }
}
