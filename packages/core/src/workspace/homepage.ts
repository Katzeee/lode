// Purpose: Reads a supertag definition's ordered homepage entries independently from its content template outline.

import { kindRead } from "../graph/document-type.ts";
import type { Graph } from "../graph/graph.ts";
import { homepageContainerOf, homepageEntries } from "../graph/homepage.ts";
import { isPresent } from "../graph/presence.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { showsProjectedRow } from "../projection/outline.ts";
import { contextOf } from "../projection/proxy.ts";
import { kindAt, throughBoundary } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isSupertagAt } from "../projection/tag-reads.ts";
import type { Kind } from "../store/kinds.ts";
import { readNodeView } from "../views/reads.ts";
import type { EffectiveNodeView } from "../views/view.ts";
import { readNodeHeader, type NodeHeader } from "./outline.ts";

export type SupertagHomepageEntry = {
  readonly node: NodeAddress;
  readonly link: "original" | "reference";
  readonly kind: Kind | undefined;
  readonly header: NodeHeader;
  readonly view: EffectiveNodeView;
};

export type SupertagHomepage = {
  readonly supertag: NodeAddress;
  readonly header: NodeHeader;
  readonly container: NodeAddress | undefined;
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
  const rawContainer = homepageContainerOf(graph, tag);
  const projectContext = isProjected(resolved) ? contextOf(resolved) : undefined;
  const container =
    rawContainer === undefined
      ? undefined
      : projectContext === undefined
        ? rawContainer
        : throughBoundary(graph, projectContext, rawContainer);
  const entries = homepageEntries(graph, tag).map(({ node, link }): SupertagHomepageEntry => {
    const entryNode = projectContext === undefined ? node : throughBoundary(graph, projectContext, node);
    return {
      node: entryNode,
      link,
      kind: projectContext === undefined ? kindRead(graph, node) : kindAt(graph, entryNode),
      header: readNodeHeader(graph, entryNode),
      view: readNodeView(graph, entryNode, accountId),
    };
  });
  return {
    supertag: resolved,
    header: readNodeHeader(graph, resolved),
    container,
    entries,
  };
}
