// Purpose: Reads the rows and field input an outline shows at one address.

import type { Graph } from "../graph/graph.ts";
import { descriptionRead } from "../graph/presence.ts";
import { isInputPosition, valueSlots } from "../graph/tuples.ts";
import { canDeleteOutlineLine, endOf } from "../operations/command-guards.ts";
import { canEditName, canList } from "../operations/guards.ts";
import { isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { lineTextTarget, outlineName, type OutlineNameRun } from "../projection/line-text.ts";
import { outlineLines, type OutlineLine } from "../projection/outline.ts";
import { childrenOf, definitionAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import type { Kind } from "../store/kinds.ts";

export type NodeHeader = {
  name: OutlineNameRun[];
  canEditName: boolean;
  description: string | undefined;
  tags: { node: NodeAddress; name: OutlineNameRun[] }[];
};

export type OutlineRow = OutlineLine &
  NodeHeader & {
    kind: Kind | undefined;
    definition: NodeAddress | undefined;
    hasChildren: boolean;
    offersChildInput: boolean;
    canDelete: boolean;
  };

/** A single outline level. An input is addressed by its field because it has no node of its own. */
export type Outline = {
  node: NodeAddress;
  rows: OutlineRow[];
  offersChildInput: boolean;
  input: { tuple: NodeAddress } | undefined;
};

export function readNodeHeader(graph: Graph, address: NodeAddress): NodeHeader {
  const node = resolveAddress(graph, address);
  return readHeader(graph, node, node);
}

function readHeader(graph: Graph, node: NodeAddress, label: NodeAddress): NodeHeader {
  return {
    name: outlineName(graph, label),
    canEditName: canEditName(graph, endOf(resolveAddress(graph, label))),
    description: descriptionRead(graph, storedNode(node)),
    tags: tagBadgesAt(graph, node).map((tag) => ({ node: tag, name: outlineName(graph, tag) })),
  };
}

export function readOutline(graph: Graph, address: NodeAddress): Outline {
  const node = resolveAddress(graph, address);
  const rows = outlineLines(graph, node).map((line): OutlineRow => {
    const target = resolveAddress(graph, line.node);
    const definition = definitionAt(graph, target);
    const label = lineTextTarget(graph, node, target).address;
    return {
      ...line,
      ...readHeader(graph, target, label),
      kind: kindAt(graph, target),
      definition,
      hasChildren: outlineLines(graph, target).length > 0 || hasValueInput(graph, target),
      offersChildInput: offersChildInput(graph, target),
      canDelete: canDeleteOutlineLine(graph, target, node),
    };
  });
  return {
    node,
    rows,
    offersChildInput: offersChildInput(graph, node),
    input: hasValueInput(graph, node) ? { tuple: node } : undefined,
  };
}

function offersChildInput(graph: Graph, node: NodeAddress): boolean {
  return !sameAddress(node, graph.system.trash) && canList(graph, endOf(node));
}

export function readSidebarRows(graph: Graph, address: NodeAddress): OutlineRow[] {
  return kindAt(graph, address) === "journal"
    ? []
    : readOutline(graph, address).rows.map((row) => (row.kind === "journal" ? { ...row, hasChildren: false } : row));
}

function hasValueInput(graph: Graph, node: NodeAddress): boolean {
  return isProjected(node)
    ? kindAt(graph, node) === "tuple" && definitionAt(graph, node) !== undefined && childrenOf(graph, node).length === 0
    : (valueSlots(graph, node)?.some(isInputPosition) ?? false);
}
