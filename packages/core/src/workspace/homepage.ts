// Purpose: Reads a supertag definition's ordered homepage entries independently from its content template outline.

import { kindRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { homepageContainerOf, homepageEntries } from "../graph/homepage.ts";
import { isPresent } from "../graph/presence.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isSupertagAt } from "../projection/tag-reads.ts";
import type { Kind } from "../store/kinds.ts";
import type { NodeId } from "../store/node-id.ts";
import { readNodeView } from "../views/reads.ts";
import type { EffectiveNodeView } from "../views/view.ts";
import { readNodeHeader, type NodeHeader } from "./outline.ts";

export type SupertagHomepageEntry = {
  readonly node: NodeId;
  readonly link: "original" | "reference";
  readonly kind: Kind | undefined;
  readonly header: NodeHeader;
  readonly view: EffectiveNodeView;
};

export type SupertagHomepage = {
  readonly supertag: NodeId;
  readonly header: NodeHeader;
  readonly container: NodeId | undefined;
  readonly entries: readonly SupertagHomepageEntry[];
};

/** Reads the supertag's homepage (ordered tabs + each tab's effective view), separate from its Content Template. */
export function readSupertagHomepage(
  graph: Graph,
  address: NodeAddress,
  accountId?: string,
): SupertagHomepage | undefined {
  const resolved = resolveAddress(graph, address);
  const tag = storedNode(resolved);
  if (
    !isPresent(graph, tag) ||
    !isSupertagAt(graph, resolved) ||
    (isProjected(resolved) && !showsProjectedRow(graph, resolved))
  ) {
    return undefined;
  }
  const container = homepageContainerOf(graph, tag);
  const entries = homepageEntries(graph, tag).map(({ node, link }): SupertagHomepageEntry => ({
    node,
    link,
    kind: kindRead(graph, node),
    header: readNodeHeader(graph, node),
    view: readNodeView(graph, node, accountId),
  }));
  return {
    supertag: tag,
    header: readNodeHeader(graph, tag),
    container,
    entries,
  };
}
