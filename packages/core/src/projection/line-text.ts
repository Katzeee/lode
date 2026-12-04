// Purpose: Reads the shared text targets and mention captions used by outline rendering and text commands.

import { nameOf } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { runs, type Run } from "../store/text.ts";
import { addressKey, storedNode, type NodeAddress } from "./address.ts";
import { namedAssociationAt, namedHolderAt } from "./holders.ts";
import { definitionAt, inlineTargetAt } from "./readers.ts";
import { resolveAddress } from "./resolve.ts";

type LineTextTarget = { address: NodeAddress; kind: "alias" | "name" };

export function lineTextTarget(graph: Graph, parent: NodeAddress, node: NodeAddress): LineTextTarget {
  const alias = namedHolderAt(graph, parent, node);
  return alias === undefined
    ? { address: definitionAt(graph, node) ?? node, kind: "name" }
    : { address: alias, kind: "alias" };
}

type NameRun = Omit<Run, "ref">;

/** The text still contains one UTF-16 anchor per mention, so its offsets can be used for commands. */
export type OutlineNameRun = NameRun &
  ({ ref?: undefined; caption?: undefined } | { ref: NodeAddress; caption: string });

export function outlineName(graph: Graph, address: NodeAddress): OutlineNameRun[] {
  const host = resolveAddress(graph, address);
  return runs(nameOf(graph, storedNode(host))).map(({ ref, ...run }) => {
    if (ref === undefined) {
      return run;
    }
    const target = inlineTargetAt(graph, host, ref);
    return { ...run, ref: target, caption: mentionCaption(graph, host, target) };
  });
}

export function mentionCaption(graph: Graph, host: NodeAddress, subject: NodeAddress): string {
  return plainTextWithInlines(graph, namedAssociationAt(graph, host, subject) ?? subject, new Set());
}

/** Flatten nested names, truncating at the fourth level and at cycles as the caption reader does. */
function plainTextWithInlines(graph: Graph, address: NodeAddress, reading: ReadonlySet<string>): string {
  const node = resolveAddress(graph, address);
  const key = addressKey(node);
  if (reading.has(key) || reading.size >= 4) {
    return "...";
  }
  const inner = new Set([...reading, key]);
  return runs(nameOf(graph, storedNode(node)))
    .map((run) =>
      run.ref !== undefined
        ? plainTextWithInlines(graph, inlineTargetAt(graph, node, run.ref), inner).repeat(run.text.length)
        : (run.date?.repeat(run.text.length) ?? run.text),
    )
    .join("");
}
