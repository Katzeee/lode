// Purpose: Sets and removes the alias a host shows for a subject, each as one command.

import { effectiveHolder } from "../graph/associations.ts";
import type { NodeId } from "../store/node-id.ts";
import { isProjected, type NodeAddress } from "../projection/address.ts";
import {
  offersRemoveAlias,
  offersSetAlias,
  removesAlias,
  storedAliasText,
  writesAlias,
} from "../operations/alias-guards.ts";
import { removeAliasAt, setAliasAt } from "../operations/alias.ts";
import type { Writer } from "../operations/writer.ts";
import { addressForWrite, nodeForWrite } from "./address.ts";

/**
 * Sets the alias `host` shows for `subject`, offered where the subject is listed by the host as a
 * reference or mentioned in its name. Each refusal, and an alias already equal to the stored text, is
 * decided before any materialization. The host materializes first, then the subject; the pair's effective
 * holder is renamed where it is, or a new one is created. Text equal to the subject's name is stored
 * shortened (`storedAliasText`).
 *
 * Intentional difference from the reference system: it accepts an empty alias, leaving an unnamed holder
 * associated that shows nothing and that Remove alias is no longer offered for. Here empty text removes
 * the alias, as Remove alias does.
 *
 * Returns whether anything was written.
 */
export function setAlias(writer: Writer, host: NodeAddress, subject: NodeAddress, text: string): boolean {
  const { graph } = writer;
  if (!offersSetAlias(graph, host, subject)) {
    return false;
  }
  if (text === "") {
    return removeAliasFor(writer, host, subject);
  }
  const alias = storedAliasText(graph, subject, text);
  if (!writesAlias(graph, host, subject, alias)) {
    return false;
  }
  const pair = pairForWrite(writer, host, subject);
  return pair !== undefined && setAliasAt(writer, pair.host, pair.subject, alias) !== undefined;
}

/**
 * Removes the alias `host` shows for `subject`, offered only while a named holder shows it, as one
 * command over every live holder of the pair (`removeAliasAt`). Returns whether anything was written.
 */
export function removeAlias(writer: Writer, host: NodeAddress, subject: NodeAddress): boolean {
  return offersRemoveAlias(writer.graph, host, subject) && removeAliasFor(writer, host, subject);
}

/**
 * Remove alias's writes, which an empty Set alias and an emptied aliased line also run: nothing when no
 * holder of the pair has a name to clear or is empty, decided before any materialization; otherwise the
 * host materializes, which may transfer an external holder to its copy, and the pair's real holders lose
 * the alias. A subject the host's copying does not reach has no stored pair. Returns whether anything
 * was written.
 */
export function removeAliasFor(writer: Writer, host: NodeAddress, subject: NodeAddress): boolean {
  if (!removesAlias(writer.graph, host, subject)) {
    return false;
  }
  const hostNode = nodeForWrite(writer, host);
  const subjectNode = addressForWrite(writer, subject);
  if (hostNode === undefined || isProjected(subjectNode)) {
    return false;
  }
  removeAliasAt(writer, hostNode, subjectNode);
  return true;
}

/** The host materialized first, so a subject inside its projection names the copy that copying made. */
function pairForWrite(
  writer: Writer,
  host: NodeAddress,
  subject: NodeAddress,
): { host: NodeId; subject: NodeId } | undefined {
  const hostNode = nodeForWrite(writer, host);
  const subjectNode = hostNode === undefined ? undefined : nodeForWrite(writer, subject);
  return hostNode === undefined || subjectNode === undefined ? undefined : { host: hostNode, subject: subjectNode };
}

/** The pair's holder once the pair is stored, for a command that writes the holder an address showed. */
export function storedHolder(writer: Writer, host: NodeAddress, subject: NodeAddress): NodeId | undefined {
  const pair = pairForWrite(writer, host, subject);
  return pair === undefined ? undefined : effectiveHolder(writer.graph, pair.host, pair.subject);
}
