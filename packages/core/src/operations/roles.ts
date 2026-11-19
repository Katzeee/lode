// Purpose: Sets the supertag role on a node: assigns the tag-definition kind when it has none, then adds the supertag marker to its tags.

import { kindRead } from "../graph/presence.ts";
import { peerOf } from "../store/command-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { writeRoleKind } from "../store/records.ts";
import { addsTemplate } from "./tag-guards.ts";
import { addTemplate } from "./tags.ts";
import type { Writer } from "./writer.ts";

/**
 * Gives `node` the supertag role: nothing when it already holds it or is a system node; otherwise the
 * kind `tagDef` when the node has no kind (a kind it has stays), then the supertag marker added as any
 * tag is added, after the values the node already has. No initialization runs. No command clears a
 * role: deleting the marker value clears it and keeps the kind.
 */
export function setSupertagRole(writer: Writer, node: NodeId): void {
  const { graph } = writer;
  const marker = graph.system.supertag;
  if (!addsTemplate(graph, node, marker)) {
    return;
  }
  if (kindRead(graph, node) === undefined) {
    writer.touch(node);
    writeRoleKind(graph.store, node, peerOf(writer.command), "tagDef");
  }
  addTemplate(writer, node, marker);
}
