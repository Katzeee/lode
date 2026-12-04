// Purpose: Reads the rows and field input an outline shows at one address.

import type { Graph } from "../graph/graph.ts";
import { descriptionRead } from "../graph/presence.ts";
import { isInputPosition, valueSlots } from "../graph/tuples.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { lineTextTarget, outlineName, type OutlineNameRun } from "../projection/line-text.ts";
import { outlineLines, type OutlineLine } from "../projection/outline.ts";
import { childrenOf, definitionAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import type { Kind } from "../store/kinds.ts";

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
    const label = lineTextTarget(graph, node, target).address;
    return {
      ...line,
      name: outlineName(graph, label),
      description: descriptionRead(graph, storedNode(target)),
      kind: kindAt(graph, target),
      definition,
      tags: tagBadgesAt(graph, target).map((tag) => ({ node: tag, name: outlineName(graph, tag) })),
    };
  });
  return { node, rows, input: hasValueInput(graph, node) ? { tuple: node } : undefined };
}

function hasValueInput(graph: Graph, node: NodeAddress): boolean {
  return isProjected(node)
    ? kindAt(graph, node) === "tuple" && definitionAt(graph, node) !== undefined && childrenOf(graph, node).length === 0
    : (valueSlots(graph, node)?.some(isInputPosition) ?? false);
}
