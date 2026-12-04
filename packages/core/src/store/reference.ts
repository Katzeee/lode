// Purpose: Qualifies stored node identities with their workspace and encodes foreign listing targets.

import type { DocId } from "./doc-id.ts";
import type { NodeId } from "./node-id.ts";

export type NodeReference = Readonly<{ workspace: DocId; node: NodeId }>;

const FOREIGN = "workspace-ref:";

export function isForeignTarget(target: NodeId): boolean {
  return target.startsWith(FOREIGN);
}

/** Local edges use the same identity as every other occurrence in the document. */
export function referenceTarget(workspace: DocId, reference: NodeReference): NodeId {
  return reference.workspace === workspace
    ? reference.node
    : (`${FOREIGN}${reference.workspace}:${reference.node}` as NodeId);
}

export function readReference(workspace: DocId, target: NodeId): NodeReference {
  if (!isForeignTarget(target)) {
    return { workspace, node: target };
  }
  const separator = target.indexOf(":", FOREIGN.length);
  return { workspace: target.slice(FOREIGN.length, separator) as DocId, node: target.slice(separator + 1) as NodeId };
}
