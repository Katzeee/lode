// Purpose: Defines the four kinds of address a command takes and resolves them for a write, materializing every projected part first.

import type { NodeId } from "../store/node-id.ts";
import type { Graph } from "../graph/graph.ts";
import { addressKey, isProjected, sameAddress, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { resolveAddress, resolveThrough } from "../projection/resolve.ts";
import { materialize } from "../operations/materialize/materialize.ts";
import type { Writer } from "../operations/writer.ts";

/** One listing of a node under a parent, either of them possibly projected. */
export type OccurrenceAddress = { readonly parent: NodeAddress; readonly node: NodeAddress };

/** A text range of a host's name, in UTF-16 code units, `end` exclusive. */
export type InlineRange = { readonly host: NodeAddress; readonly start: number; readonly end: number };

/**
 * A logical item of a relational read with the provenance the caller observed, so a command acts on
 * every contribution it saw and a removed item cannot reappear from another candidate: an association
 * pair with its live holders. A folded tag value needs no item: Remove tag reads the provenance it
 * observes on the host it materializes, since a projected host has no stored applications before.
 */
export type AggregateItem = {
  readonly kind: "alias";
  readonly host: NodeAddress;
  readonly subject: NodeAddress;
  readonly holders: readonly NodeId[];
};

/**
 * Where the outline shows `node` under `parent`, or -1: a display read for the commands that act on what
 * the outline shows, such as indent's previous line and outdent's path. It is not the listing a write
 * tests, since a template line shows a node the parent does not list.
 */
export function lineIndex(graph: Graph, parent: NodeAddress, node: NodeAddress): number {
  const target = resolveAddress(graph, node);
  return outlineLines(graph, parent).findIndex((line) => sameAddress(line.node, target));
}

/**
 * The node a write to `address` acts on. A NodeId is that node, never redirected, even once it has
 * retired from a role: a reference keeps naming the node it names. A projection materializes first and
 * yields the node now standing for it; one the copying never reaches yields none, and the command then
 * writes nothing to it.
 */
export function nodeForWrite(writer: Writer, address: NodeAddress): NodeId | undefined {
  const resolved = addressForWrite(writer, address);
  return isProjected(resolved) ? materialize(writer, resolved) : resolved;
}

/**
 * What an address names within a command: a projection this command already copied names the copy it
 * wrote, even one that is not current, such as a copy whose owner the copying never reached; anything
 * else reads as `resolveAddress` reads it. A command acting on several addresses reads each through it,
 * so a later address keeps naming what an earlier write reached.
 */
export function addressForWrite(writer: Writer, address: NodeAddress): NodeAddress {
  return resolveThrough(writer.graph, writer.written, address);
}

/**
 * The parent first, since materializing an outer context copies the projection inside it; the node then
 * resolves to its copy, or materializes in its own context.
 */
export function occurrenceForWrite(
  writer: Writer,
  occurrence: OccurrenceAddress,
): { parent: NodeId; node: NodeId } | undefined {
  const parent = nodeForWrite(writer, occurrence.parent);
  if (parent === undefined) {
    return undefined;
  }
  const node = nodeForWrite(writer, occurrence.node);
  return node === undefined ? undefined : { parent, node };
}

/** A copy's name is created with its projection's text, so the range keeps its positions. */
export function inlineRangeForWrite(
  writer: Writer,
  range: InlineRange,
): { host: NodeId; start: number; end: number } | undefined {
  const host = nodeForWrite(writer, range.host);
  return host === undefined ? undefined : { host, start: range.start, end: range.end };
}

/**
 * A selection resolved, each node once in selection order: two occurrences of one node are one selected
 * node, so a command over a selection writes each node once.
 */
export function distinctAddresses(writer: Writer, nodes: readonly NodeAddress[]): NodeAddress[] {
  const seen = new Set<string>();
  return nodes
    .map((each) => addressForWrite(writer, each))
    .filter((each) => !seen.has(addressKey(each)) && seen.add(addressKey(each)));
}
