// Purpose: Decides, from reads at addresses, which alias and inline requests are refused or change nothing, before a command materializes and inside the alias primitives.

import { candidateHolders } from "../graph/associations.ts";
import { hasName, nameOf } from "../graph/content.ts";
import { holderIsEmpty } from "../graph/emptiness.ts";
import type { Graph } from "../graph/graph.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import type { NodeId } from "../store/node-id.ts";
import { inlineMentions, runs } from "../store/text.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { holderAt } from "../projection/holders.ts";
import { childrenOf, inlineAt, inlineTargetAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { endOf } from "./command-guards.ts";
import { isSpecialRootNode, stored, type End } from "./guards.ts";

/**
 * A system node holds no association: the reference system keeps the definitions in a read-only file of
 * their own, and allocating a holder under one would bypass the owner guard. A copy is an ordinary node.
 */
export function canAssociate(graph: Graph, host: End): boolean {
  return !stored(host, (id) => isSystemNode(graph.system, id));
}

/**
 * Whether `subject` shows in `host`'s context, where an alias applies: listed by the host as a
 * reference, or mentioned in the host's name. A chat or tuple name mentions nothing, and a host listing
 * its own original shows no alias for it.
 */
export function isReferenceOrMentionAt(graph: Graph, host: NodeAddress, subject: NodeAddress): boolean {
  const context = resolveAddress(graph, host);
  const target = resolveAddress(graph, subject);
  return (
    childrenOf(graph, context).some((line) => line.link === "reference" && sameAddress(line.node, target)) ||
    inlineAt(graph, context).some((each) => sameAddress(each, target))
  );
}

/** Whether Set alias is offered for `subject` in `host`'s context: a host that may associate, showing the subject. */
export function offersSetAlias(graph: Graph, host: NodeAddress, subject: NodeAddress): boolean {
  const context = resolveAddress(graph, host);
  return canAssociate(graph, endOf(context)) && isReferenceOrMentionAt(graph, context, subject);
}

/**
 * The holder whose name the context shows in place of the subject's: the pair's holder, when the subject
 * shows in the host's context and the holder's name is not empty.
 */
export function namedHolderAt(graph: Graph, host: NodeAddress, subject: NodeAddress): NodeAddress | undefined {
  if (!isReferenceOrMentionAt(graph, host, subject)) {
    return undefined;
  }
  const holder = holderAt(graph, host, subject);
  return holder !== undefined && hasName(graph, storedNode(holder)) ? holder : undefined;
}

/** Whether Remove alias is offered: where Set alias is, and only while the context shows a named holder. */
export function offersRemoveAlias(graph: Graph, host: NodeAddress, subject: NodeAddress): boolean {
  return offersSetAlias(graph, host, subject) && namedHolderAt(graph, host, subject) !== undefined;
}

/**
 * The text Set alias stores: text equal to the subject's plain name is stored as its first 12 UTF-16
 * code units followed by an ellipsis, as the reference system's command line stores it.
 */
export function storedAliasText(graph: Graph, subject: NodeAddress, text: string): string {
  return isPlainText(graph, storedNode(resolveAddress(graph, subject)), text) ? `${text.slice(0, 12)}…` : text;
}

/** Whether setting the pair's alias to `text` writes anything: no holder has it yet as its whole plain name. */
export function writesAlias(graph: Graph, host: NodeAddress, subject: NodeAddress, text: string): boolean {
  const holder = holderAt(graph, host, subject);
  return holder === undefined || !isPlainText(graph, storedNode(holder), text);
}

/**
 * Whether removing the pair's alias writes anything: some live holder of the pair has a name to clear or
 * is already empty enough to dissociate. A projected host reads the holder its projection shows.
 */
export function removesAlias(graph: Graph, host: NodeAddress, subject: NodeAddress): boolean {
  const context = resolveAddress(graph, host);
  const target = resolveAddress(graph, subject);
  const holders =
    isProjected(context) || isProjected(target)
      ? [holderAt(graph, context, target) ?? []].flat().map(storedNode)
      : candidateHolders(graph, context, target);
  return holders.some((holder) => hasName(graph, holder) || holderIsEmpty(graph, holder));
}

/** A name of one unformatted run reading `text`. */
function isPlainText(graph: Graph, node: NodeId, text: string): boolean {
  const [run, ...rest] = runs(nameOf(graph, node));
  return rest.length === 0 && run !== undefined && Object.keys(run).length === 1 && run.text === text;
}

/**
 * The target of the one mention anchor that the range `[nameStart, nameEnd)` of the host's stored name
 * covers, in UTF-16 code units of that name, as the host's address reads the target; undefined when the
 * range is not exactly one mention anchor.
 */
export function mentionAt(
  graph: Graph,
  host: NodeAddress,
  nameStart: number,
  nameEnd: number,
): NodeAddress | undefined {
  const context = resolveAddress(graph, host);
  if (nameEnd !== nameStart + 1) {
    return undefined;
  }
  const mention = inlineMentions(nameOf(graph, storedNode(context))).find((each) => each.index === nameStart);
  return mention === undefined ? undefined : inlineTargetAt(graph, context, mention.target);
}

/**
 * Whether Unlink, keeping the text, is offered for the mention at `[nameStart, nameEnd)` of the host's
 * name: the range is one mention in the host's stored name, and the host is neither a system node, Trash
 * nor Schema, nor a tuple, whose name is a field title.
 */
export function canUnlink(graph: Graph, host: NodeAddress, nameStart: number, nameEnd: number): boolean {
  const context = resolveAddress(graph, host);
  return (
    !stored(endOf(context), (id) => isSystemNode(graph.system, id) || isSpecialRootNode(graph, id)) &&
    kindAt(graph, context) !== "tuple" &&
    mentionAt(graph, context, nameStart, nameEnd) !== undefined
  );
}
