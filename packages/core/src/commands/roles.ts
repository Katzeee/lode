// Purpose: Converts selected nodes to supertags as one command: each is listed and owned by the chosen owner and gets the supertag role.

import type { NodeAddress } from "../projection/address.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { endOf } from "../operations/command-guards.ts";
import { canList } from "../operations/guards.ts";
import { addChild } from "../operations/listing.ts";
import { setOwner } from "../operations/owner.ts";
import { setSupertagRole } from "../operations/document-type.ts";
import { ensureDefaultSupertagSearch } from "../operations/homepage.ts";
import { offersConvertToSupertag } from "../operations/tag-guards.ts";
import type { Writer } from "../operations/writer.ts";
import { distinctAddresses, nodeForWrite } from "./address.ts";

/**
 * Converts every selected node to a supertag, `nodes[0]` being the focused node, as one command. Each
 * node is listed by `owner` if it is not (Schema when no owner is given; the command list passes the
 * focused node's own owner), gets the supertag role (keeping any non-search kind it has), receives its
 * default "Everything tagged #..." Table search homepage entry, and then has `owner` as its owner, as
 * the owner guard allows. A selection holding a supertag or search is not offered.
 *
 * The reference system also writes a colour value into the metanode and suggests fields, both deferred.
 *
 * Returns whether the command was offered.
 */
export function convertToSupertag(writer: Writer, nodes: readonly NodeAddress[], owner?: NodeAddress): boolean {
  const { graph } = writer;
  const destination = owner ?? graph.system.schema;
  if (!offersConvertToSupertag(graph, nodes) || !canList(graph, endOf(resolveAddress(graph, destination)))) {
    return false;
  }
  for (const address of distinctAddresses(writer, nodes)) {
    convertOne(writer, address, destination);
  }
  return true;
}

function convertOne(writer: Writer, address: NodeAddress, owner: NodeAddress): void {
  const node = nodeForWrite(writer, address);
  const parent = nodeForWrite(writer, owner);
  if (node === undefined || parent === undefined) {
    return;
  }
  addChild(writer, parent, node);
  if (setSupertagRole(writer, node)) {
    ensureDefaultSupertagSearch(writer, node);
  }
  setOwner(writer, node, parent);
}
