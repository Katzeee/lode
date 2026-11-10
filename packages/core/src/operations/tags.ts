// Purpose: Adds and removes a node's tags on derived metanode and application ids, and creates or releases its metanode.

import { isEmpty, isEmptyByValue } from "../graph/emptiness.ts";
import { effectiveMetanode, metanodeTargets } from "../graph/metanode.ts";
import { ownerOf } from "../graph/presence.ts";
import { isSystemNode } from "../graph/system-nodes.ts";
import { tupleValues } from "../graph/tuples.ts";
import { applicationId, metanodeId, nextDerivedId } from "../store/derived-id.ts";
import type { NodeId } from "../store/node-id.ts";
import { deleteRelationRecords, relationRecords } from "../store/relations.ts";
import { applications, rawTagValues } from "../tags/fold.ts";
import { addChild, removeChild, unlistFrom } from "./listing.ts";
import { moveToTrash } from "./owner.ts";
import type { Writer } from "./writer.ts";

/**
 * The host's effective metanode, or a new one when it has none; undefined for a system node without one,
 * which the reference system keeps in a read-only file of its own.
 */
export function createMetanodeIfMissing(writer: Writer, host: NodeId): NodeId | undefined {
  const existing = effectiveMetanode(writer.graph, host);
  return existing !== undefined || isSystemNode(writer.graph.system, host) ? existing : createMetanode(writer, host);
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
 * Adds `tag` to the host's tags. A tag already among the folded values is not written again. Otherwise it
 * goes to the first application the effective metanode lists, whichever metanode owns that application:
 * an empty first value is replaced, anything else gets the tag appended. With no application, a new one
 * is created, in a metanode itself created when missing. A system node is never tagged.
 */
export function addTemplate(writer: Writer, host: NodeId, tag: NodeId): void {
  const { graph } = writer;
  if (isSystemNode(graph.system, host) || rawTagValues(graph, host).some((value) => value.node === tag)) {
    return;
  }
  const metanode = effectiveMetanode(graph, host);
  const application = metanode === undefined ? undefined : applications(graph, metanode)[0];
  if (application === undefined) {
    const created = createApplication(writer, metanode ?? createMetanode(writer, host));
    addChild(writer, created, tag);
    return;
  }
  const first = tupleValues(graph, application)[0];
  if (first !== undefined && isEmpty(graph, first.node)) {
    replaceEmptyValue(writer, application, first.node, tag);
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
 * The tag takes the empty first value's place. An owned empty value goes to the top of Trash and off the
 * application; any other is only unlisted. No new empty value is due, since the tag follows at once. The
 * application is written first, so that losing its last support to the move into Trash does not make it
 * real and lose its other values.
 */
function replaceEmptyValue(writer: Writer, application: NodeId, empty: NodeId, tag: NodeId): void {
  writer.touch(application);
  if (ownerOf(writer.graph, empty) === application) {
    moveToTrash(writer, empty);
  }
  unlistFrom(writer, empty, application);
  addChild(writer, application, tag, 0);
}

/**
 * Removes `tag` from every occurrence the command observes in its provenance, so it cannot reappear from
 * another candidate; a concurrent addition the command did not observe survives. The fold can read one
 * node as several values, so every value of the node counts. Each application then left empty is removed
 * from the host's metanode that lists it, which need not be its owner: an application that metanode owns
 * becomes ownerless and keeps its empty value, and one another node's metanode owns only loses the host's
 * occurrence. A system node's listing refuses both removals.
 */
export function removeTemplate(writer: Writer, host: NodeId, tag: NodeId): void {
  const { graph } = writer;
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
  const observed = relationRecords(graph.store, host).filter(
    (record) => record.type === "meta" && record.target === metanode,
  );
  if (moveToTrash(writer, metanode)) {
    deleteRelationRecords(graph.store, host, observed);
  }
}
