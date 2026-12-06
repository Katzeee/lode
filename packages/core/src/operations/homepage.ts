// Purpose: Creates and maintains a supertag definition's ordered homepage container and default "Everything tagged" search node.

import { nameString, writableName } from "../graph/content.ts";
import { homepageEntries } from "../graph/homepage.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import type { SearchQuery } from "../search/query.ts";
import { defaultSearchId, homepageId } from "../store/derived-id.ts";
import { readDocId } from "../store/doc-id.ts";
import { sharedView } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { DEFAULT_SUPERTAG_SEARCH_VIEW } from "../views/view.ts";
import { activateSearch } from "./document-type.ts";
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
 * descending, matching the reference system's `GA → YA → XA → FA` path. Uses derived identities and
 * `nameBase` so concurrent Supertag conversions converge on one homepage container and one default tab.
 */
export function ensureDefaultSupertagSearch(writer: Writer, tag: NodeId): NodeId | undefined {
  const { graph } = writer;
  const workspace = readDocId(graph.store.doc);
  if (workspace === undefined) {
    return undefined;
  }
  const container = ensureHomepageContainer(writer, tag);
  if (homepageEntries(graph, tag).length > 0) {
    return homepageEntries(graph, tag)[0]!.node;
  }
  const search = defaultSearchId(tag);
  const tagName = nameString(graph, tag);
  const title = tagName !== "" ? `Everything tagged #${tagName}` : "Everything tagged";
  const query: SearchQuery = { type: "supertag", tag: { workspace, node: tag } };
  if (!graph.store.has(search)) {
    writer.create([
      {
        id: search,
        parent: container,
        listed: true,
        kind: "search",
        searchQuery: query,
        sharedView: DEFAULT_SUPERTAG_SEARCH_VIEW,
        nameBase: [{ insert: title }],
      },
    ]);
  } else {
    writer.touch(search);
    setOwner(writer, search, container);
    activateSearch(writer, search, query);
    sharedView.write(graph.store, search, writer.command, DEFAULT_SUPERTAG_SEARCH_VIEW);
    if (title !== "" && nameString(graph, search) === "") {
      writableName(graph, search).insert(0, title);
    }
    listUnder(writer, search, container, 0);
  }
  return search;
}
