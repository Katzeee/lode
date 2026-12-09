// Purpose: Creates and maintains a supertag definition's ordered homepage container and default "Everything tagged" search node.

import { nameString } from "../graph/content.ts";
import { homepageEntries } from "../graph/homepage.ts";
import { defaultSearchId, homepageId, nextDerivedId, searchExpressionId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { DEFAULT_SUPERTAG_SEARCH_VIEW } from "../views/view.ts";
import { ensureDerivedContainer } from "./derived.ts";
import type { Writer } from "./writer.ts";

/** Ensures the supertag definition has its derived, unlisted homepage entries container. */
export function ensureHomepageContainer(writer: Writer, tag: NodeId): NodeId {
  return ensureDerivedContainer(writer, tag, homepageId(tag));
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
      boundOwner: search,
      listed: false,
      kind: "group",
    },
  ]);
  writer.establish([{ type: "listing", parent: exprContainer, id: tag }]);
  return search;
}
