// Purpose: Creates and maintains a supertag definition's ordered homepage container and default "Everything tagged" search node.

import { nameString } from "../graph/content.ts";
import { homepageEntries } from "../graph/homepage.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { defaultSearchId, homepageId, nextDerivedId, searchExpressionId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { DEFAULT_SUPERTAG_SEARCH_VIEW } from "../views/view.ts";
import { listUnder } from "./listing.ts";
import { setOwner } from "./owner.ts";
import type { Writer } from "./writer.ts";

/** Ensures the supertag definition has its derived, unlisted homepage entries container. */
export function ensureHomepageContainer(writer: Writer, tag: NodeId): NodeId {
  const { graph } = writer;
  const container = homepageId(tag);
  if (!graph.store.has(container)) {
    writer.create([{ id: container, parent: tag, listed: false, kind: "group" }]);
  } else if (!isPresent(graph, container) || ownerOf(graph, container) !== tag) {
    writer.touch(container);
    setOwner(writer, container, tag);
  }
  return container;
}

/**
 * Ensures `tag` has an initial "Everything tagged #..." Table search entry sorted by `createdAt`
 * descending, matching the reference system's `GA → YA → XA → FA` path. Allocates the next derived
 * generation with `nameBase` so both initial and post-Undo concurrent conversions converge on one
 * search node with a single idempotent title.
 */
export function ensureDefaultSupertagSearch(writer: Writer, tag: NodeId): NodeId | undefined {
  const { graph } = writer;
  const container = ensureHomepageContainer(writer, tag);
  if (homepageEntries(graph, tag).length > 0) {
    return homepageEntries(graph, tag)[0]!.node;
  }
  const search = nextDerivedId(graph.store, defaultSearchId(tag));
  const exprContainer = searchExpressionId(search, "creation");
  const tagName = nameString(graph, tag);
  const title = tagName !== "" ? `Everything tagged #${tagName}` : "Everything tagged";
  writer.create([
    {
      id: search,
      parent: container,
      listed: true,
      kind: "search",
      sharedView: DEFAULT_SUPERTAG_SEARCH_VIEW,
      nameBase: [{ insert: title }],
    },
    {
      id: exprContainer,
      parent: search,
      listed: false,
      kind: "group",
    },
  ]);
  listUnder(writer, tag, exprContainer);
  return search;
}
