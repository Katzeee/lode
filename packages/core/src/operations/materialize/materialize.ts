// Purpose: Materializes a projected node on its first write: outer contexts first, then the whole projection of each root, and reports the node standing for the written address.

import type { NodeId } from "../../store/node-id.ts";
import { isProjected, type NodeAddress, type Projected } from "../../projection/address.ts";
import { contextOf } from "../../projection/proxy.ts";
import { throughBoundary } from "../../projection/readers.ts";
import { isRetiredProjection } from "../../projection/resolve.ts";
import type { Writer } from "../writer.ts";
import { Copier } from "./copier.ts";

/**
 * Materializes `target` and returns the node now standing for it, recording every copy it made in the
 * command's written copies. Outer contexts come first: a projected
 * instance is materialized before the projection inside it, which then reads the outer copies as they
 * now are. Each context copies the whole projection of its root and attaches the root's copy to its
 * instance. The written target is its copy; a target outside its root's boundary, such as the projection
 * of an external holder, stands for the stored node the copying reached in its place.
 *
 * Intentional difference from the reference system: a target the copying never reaches gets no copy and
 * the result is undefined, where the reference system fails to return a node; copying it would follow
 * a relation outside the four a copy carries.
 */
export function materialize(writer: Writer, target: Projected): NodeId | undefined {
  const copier = new Copier(writer);
  try {
    return copyFor(copier, writer, target);
  } finally {
    for (const [base, copy] of copier.copies()) {
      writer.written.set(base, copy);
    }
  }
}

function copyFor(copier: Copier, writer: Writer, target: Projected): NodeId | undefined {
  const levels: Projected[] = [];
  for (let address: NodeAddress = target; isProjected(address); address = address.instance) {
    levels.unshift(address);
  }
  let standIn: NodeAddress | undefined;
  for (const level of levels) {
    const resolved = copier.resolve(level);
    if (!isProjected(resolved)) {
      continue;
    }
    const { instance } = resolved;
    if (isProjected(instance) || isRetiredProjection(writer.graph, resolved)) {
      return undefined;
    }
    if (level === target) {
      // Read before the copying writes: a copy made meanwhile would move a projected owner chain out of
      // the boundary.
      standIn = throughBoundary(writer.graph, contextOf(resolved), resolved.source);
    }
    copier.copyRoot({ instance, root: resolved.root, source: resolved.root, mode: resolved.mode }, instance);
  }
  const written = copier.resolve(target);
  if (!isProjected(written)) {
    return written;
  }
  const reached = standIn === undefined ? undefined : copier.resolve(standIn);
  return reached !== undefined && !isProjected(reached) && copier.reached(reached) ? reached : undefined;
}
