// Purpose: Defines the four kinds of address a command takes and resolves them for a write, materializing every projected part first.

import type { NodeId } from "../store/node-id.ts";
import type { TagProvenance } from "../tags/fold.ts";
import type { Graph } from "../graph/graph.ts";
import { isProjected, sameAddress, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { materialize } from "../operations/materialize/materialize.ts";
import type { Writer } from "../operations/writer.ts";

/** One listing of a node under a parent, either of them possibly projected. */
export type OccurrenceAddress = { readonly parent: NodeAddress; readonly node: NodeAddress };

/** A text range of a host's name, in UTF-16 code units, `end` exclusive. */
export type InlineRange = { readonly host: NodeAddress; readonly start: number; readonly end: number };

/**
 * A logical item of a relational read with the provenance the caller observed, so a command acts on
 * every contribution it saw and a removed item cannot reappear from another candidate: a folded tag
 * value with its application occurrences, or an association pair with its live holders.
 */
export type AggregateItem =
  | {
      readonly kind: "tag";
      readonly host: NodeAddress;
      readonly tag: NodeId;
      readonly provenance: readonly TagProvenance[];
    }
  | {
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
  const resolved = resolveAddress(writer.graph, address);
  return isProjected(resolved) ? materialize(writer, resolved) : resolved;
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
