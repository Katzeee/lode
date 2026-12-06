// Purpose: Adds and removes a node's tags on derived metanode and application ids, and creates or releases its metanode.

import { isEmpty, isEmptyByValue } from "../graph/emptiness.ts";
import { effectiveMetanode, metanodeTargets } from "../graph/metanode.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { tupleValues } from "../graph/tuples.ts";
import { applicationId, metanodeId, nextDerivedId } from "../store/derived-id.ts";
import { deleteListings, insertListing, listingEntries } from "../store/listings.ts";
import { readDocId } from "../store/doc-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { referenceTarget, type NodeReference } from "../store/reference.ts";
import { clearedTags, relationRecords } from "../store/facts.ts";
import { applications, rawTagValues } from "../tags/fold.ts";
import { addsTemplate, canTag, removesTemplate } from "./tag-guards.ts";
import { addChild, removeChild, unlistFrom } from "./listing.ts";
import { moveToTrash } from "./owner.ts";
import type { Writer } from "./writer.ts";

/**
 * The host's effective metanode, or a new one when it has none; undefined for a system node without one,
 * which the reference system keeps in a read-only file of its own.
 */
export function createMetanodeIfMissing(writer: Writer, host: NodeId): NodeId | undefined {
  const existing = effectiveMetanode(writer.graph, host);
  return existing !== undefined || !canTag(writer.graph, host) ? existing : createMetanode(writer, host);
}

/**
 * A new metanode owned by `host`, not listed, with its pointer in the allocation, at the first generation
 * of `metanodeId(host)` this replica has not allocated: first writes on two replicas converge on one
 * node, and a retired generation is never reused.
 *
 * Intentional difference from the reference system. A host that is not present may keep a raw pointer to
 * the metanode copied with it; the reference system then writes a new tag into that old Trash-owned
 * metanode, where nothing shows and nothing can remove it. Here that pointer is not live, so the tag gets
 * this new metanode: allocating touches the host, which makes it real and deletes the stale record, and
 * the tag shows and can be removed.
 */
function createMetanode(writer: Writer, host: NodeId): NodeId {
  const metanode = nextDerivedId(writer.graph.store, metanodeId(host));
  writer.create(
    [{ id: metanode, parent: host, listed: false, kind: "metanode" }],
    [{ host, relation: { type: "meta", target: metanode } }],
  );
  return metanode;
}

/**
 * Adds `tag` to the host's tags, as `addsTemplate` decides: a tag already among the folded values is not
 * written again, and a system node is never tagged. Otherwise it goes to the first application the
 * effective metanode lists, whichever metanode owns that application: an empty first value (empty as a
 * node, so an unnamed contentless tag definition in first place too) is replaced, anything else gets the
 * tag appended. With no application, a new one is created, in a metanode itself created when missing.
 */
function writableApplication(graph: Writer["graph"], host: NodeId, metanode: NodeId): NodeId | undefined {
  return applications(graph, metanode).find((app) => !clearedTags.hasApplicationClears(graph.store, host, app));
}

export function addTemplate(writer: Writer, host: NodeId, tag: NodeId): void {
  const { graph } = writer;
  if (!addsTemplate(graph, host, tag)) {
    return;
  }
  const metanode = effectiveMetanode(graph, host);
  const application = metanode === undefined ? undefined : writableApplication(graph, host, metanode);
  if (application === undefined) {
    const created = createApplication(writer, metanode ?? createMetanode(writer, host));
    addChild(writer, created, tag);
    return;
  }
  const first = tupleValues(graph, application)[0];
  if (first !== undefined && isEmpty(graph, first.node)) {
    replaceValue(writer, application, first.node, tag);
  } else {
    addChild(writer, application, tag);
  }
}

/** A new tag application in `metanode`, at the first generation this replica has not allocated. */
function createApplication(writer: Writer, metanode: NodeId): NodeId {
  const { graph } = writer;
  const application = nextDerivedId(graph.store, applicationId(metanode));
  writer.create([
    { id: application, parent: metanode, listed: true, kind: "tuple", tupleDefinitionId: graph.system.tags },
  ]);
  return application;
}

/**
 * `node` takes `value`'s place in `tuple`'s listing, adopted when it has no owner. An owned value goes to
 * the top of Trash and off the tuple; any other is only unlisted. No new empty value is due, since the
 * node follows at once. The tuple is written first, so that losing its last support to the move into
 * Trash does not make it real and lose its other values.
 */
export function replaceValue(writer: Writer, tuple: NodeId, value: NodeId, node: NodeId): void {
  const { graph } = writer;
  const visiblePosition = listedNodes(graph, tuple).indexOf(value);
  writer.touch(tuple);
  if (ownerOf(graph, value) === tuple) {
    moveToTrash(writer, value);
  }
  unlistFrom(writer, value, tuple);
  addChild(writer, tuple, node, visiblePosition);
}

/**
 * Removes `tag` from every occurrence the command observes in its provenance, so it cannot reappear from
 * another candidate; a concurrent addition the command did not observe survives. The fold can read one
 * node as several values, so every value of the node counts. Each application then left empty is removed
 * from the host's metanode that lists it, which need not be its owner: an application that metanode owns
 * becomes ownerless and keeps its empty value, and one another node's metanode owns only loses the host's
 * occurrence. Nothing on a host without the tag or a system host (`removesTemplate`), and only the
 * applications the tag was in are tested for emptiness.
 */
export function removeTemplate(writer: Writer, host: NodeId, tag: NodeId): void {
  const { graph } = writer;
  if (!removesTemplate(graph, host, tag)) {
    return;
  }
  const affected = new Set(
    rawTagValues(graph, host)
      .filter((value) => value.node === tag)
      .flatMap((value) => value.provenance.map((each) => each.application)),
  );
  // Read before any write: a removal can take the support that keeps a metanode present.
  const listings = metanodeTargets(graph, host).flatMap((metanode) =>
    applications(graph, metanode)
      .filter((application) => affected.has(application))
      .map((application) => ({ metanode, application })),
  );
  for (const application of affected) {
    removeChild(writer, application, tag);
  }
  for (const { metanode, application } of listings) {
    if (isEmptyByValue(graph, application)) {
      removeChild(writer, metanode, application);
    }
  }
}

/**
 * Moves the host's effective metanode to the top of Trash when it is empty, and deletes the pointer
 * records to it the command observes; a record written concurrently survives. The pointer is kept when
 * the owner guard refuses the move. The host gains no support: a removal only leaves it.
 */
export function removeMetanodeIfEmpty(writer: Writer, host: NodeId): void {
  const { graph } = writer;
  const metanode = effectiveMetanode(graph, host);
  if (metanode === undefined || !isEmpty(graph, metanode)) {
    return;
  }
  const observed = relationRecords
    .read(graph.store, host)
    .filter((record) => record.type === "meta" && record.target === metanode);
  if (moveToTrash(writer, metanode)) {
    relationRecords.remove(graph.store, host, observed);
  }
}

/** Adds a qualified cross-workspace supertag reference into a fresh or un-cleared tag application tuple. */
export function addForeignTagReference(writer: Writer, host: NodeId, tag: NodeReference): boolean {
  const { graph } = writer;
  const localDoc = readDocId(graph.store.doc);
  if (localDoc === undefined || tag.workspace === localDoc || !canTag(graph, host)) {
    return false;
  }
  const key = referenceTarget(localDoc, tag);
  const active = metanodeTargets(graph, host).some((meta) =>
    applications(graph, meta).some(
      (app) => listingEntries(graph.store, app).includes(key) && !clearedTags.isCleared(graph.store, host, app, key),
    ),
  );
  if (active) {
    return false;
  }
  const metanode = effectiveMetanode(graph, host) ?? createMetanode(writer, host);
  const application = writableApplication(graph, host, metanode) ?? createApplication(writer, metanode);
  writer.touch(application);
  insertListing(graph.store, application, key);
  return true;
}

/** Removes observed active occurrences of a cross-workspace supertag reference from `host`'s tag applications. */
export function removeForeignTagReference(writer: Writer, host: NodeId, tag: NodeReference): boolean {
  const { graph } = writer;
  const localDoc = readDocId(graph.store.doc);
  if (localDoc === undefined || tag.workspace === localDoc || !canTag(graph, host)) {
    return false;
  }
  const key = referenceTarget(localDoc, tag);
  const listings = metanodeTargets(graph, host).flatMap((metanode) =>
    applications(graph, metanode)
      .filter(
        (application) =>
          !clearedTags.isCleared(graph.store, host, application, key) &&
          listingEntries(graph.store, application).includes(key),
      )
      .map((application) => ({ metanode, application })),
  );
  if (listings.length === 0) {
    return false;
  }
  for (const application of new Set(listings.map((entry) => entry.application))) {
    writer.touch(application);
    deleteListings(graph.store, application, key);
  }
  for (const { metanode, application } of listings) {
    if (isEmptyByValue(graph, application)) {
      removeChild(writer, metanode, application);
    }
  }
  return true;
}
