// Purpose: Moves the inline ownership and alias holders that follow mentions when text moves from one node's name to another's.

import { effectiveHolder } from "../graph/associations.ts";
import { ownerOf } from "../graph/presence.ts";
import type { NodeId } from "../store/node-id.ts";
import { setAssociatedDataFor } from "./associations.ts";
import { canChangeOwner } from "./guards.ts";
import { setOwner } from "./owner.ts";
import type { Writer } from "./writer.ts";

/**
 * For each of `targets`, whose mentions moved from `from`'s name to `to`'s: a target `from` owns becomes
 * `to`'s, as the owner guard allows, and `from`'s holder for it moves to `to`, the same holder now owned
 * by `to` and serving (`to`, target), unless `to` already has one or the holder cannot be re-owned.
 * The caller leaves out a target `from` still mentions: its ownership and alias stay with the text that
 * still shows them.
 */
export function transferInline(writer: Writer, from: NodeId, to: NodeId, targets: Iterable<NodeId>): void {
  const { graph } = writer;
  for (const target of new Set(targets)) {
    if (ownerOf(graph, target) === from) {
      setOwner(writer, target, to);
    }
    const holder = effectiveHolder(graph, from, target);
    if (holder !== undefined && effectiveHolder(graph, to, target) === undefined && canChangeOwner(graph, holder, to)) {
      setAssociatedDataFor(writer, to, target, holder);
    }
  }
}
