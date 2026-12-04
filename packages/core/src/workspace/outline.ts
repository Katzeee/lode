// Purpose: Reads the rows and field input an outline shows at one address.

import { nameOf } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { descriptionRead } from "../graph/presence.ts";
import { isInputPosition, valueSlots } from "../graph/tuples.ts";
import { namedHolderAt } from "../operations/alias-guards.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines, type OutlineLine } from "../projection/outline.ts";
import { childrenOf, definitionAt, inlineTargetAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import type { Kind } from "../store/kinds.ts";
import { runs, type Run } from "../store/text.ts";

export type OutlineNameRun = Omit<Run, "ref"> & { ref?: NodeAddress };

export type OutlineRow = OutlineLine & {
  name: OutlineNameRun[];
  description: string | undefined;
  kind: Kind | undefined;
  definition: NodeAddress | undefined;
  tags: { node: NodeAddress; name: OutlineNameRun[] }[];
};

/** A single outline level. An input is addressed by its field because it has no node of its own. */
export type Outline = {
  node: NodeAddress;
  rows: OutlineRow[];
  input: { tuple: NodeAddress } | undefined;
};

export function readOutline(graph: Graph, address: NodeAddress): Outline {
  const node = resolveAddress(graph, address);
  const rows = outlineLines(graph, node).map((line): OutlineRow => {
    const target = resolveAddress(graph, line.node);
    const definition = definitionAt(graph, target);
    const label = namedHolderAt(graph, node, target) ?? definition ?? target;
    return {
      ...line,
      name: readName(graph, label),
      description: descriptionRead(graph, storedNode(target)),
      kind: kindAt(graph, target),
      definition,
      tags: tagBadgesAt(graph, target).map((tag) => ({ node: tag, name: readName(graph, tag) })),
    };
  });
  return { node, rows, input: hasValueInput(graph, node) ? { tuple: node } : undefined };
}

function hasValueInput(graph: Graph, node: NodeAddress): boolean {
  return isProjected(node)
    ? kindAt(graph, node) === "tuple" && definitionAt(graph, node) !== undefined && childrenOf(graph, node).length === 0
    : (valueSlots(graph, node)?.some(isInputPosition) ?? false);
}

function readName(graph: Graph, address: NodeAddress): OutlineNameRun[] {
  const resolved = resolveAddress(graph, address);
  return runs(nameOf(graph, storedNode(resolved))).map(({ ref, ...run }) =>
    ref === undefined ? run : { ...run, ref: inlineTargetAt(graph, resolved, ref) },
  );
}
