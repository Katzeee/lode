// Purpose: Runs the reference system's recursive copy of a projection directly: each copy created when first reached, with its creation facts, along exactly the four relations a copy carries.

import { isFieldConfigContainer } from "../../graph/field-containers.ts";
import { isHomepageContainer } from "../../graph/homepage.ts";
import { lists } from "../../graph/occurrences.ts";
import { isOptionalFieldsContainer } from "../../graph/optional-fields.ts";
import { ownerOf } from "../../graph/presence.ts";
import { isSearchExpressionContainer } from "../../graph/search-expression.ts";
import type { LaterFact } from "../../store/allocate.ts";
import {
  fieldOptionsId,
  fieldOptionSourcesId,
  homepageId,
  nextDerivedId,
  optionalFieldsId,
  searchExpressionId,
} from "../../store/derived-id.ts";
import type { NodeId } from "../../store/node-id.ts";
import { copyId, isProjected, storedNode, type NodeAddress, type Projected } from "../../projection/address.ts";
import { resolveThrough } from "../../projection/resolve.ts";
import { setAssociatedDataFor } from "../associations.ts";
import { canChangeOwner } from "../guards.ts";
import { addChild, adoptIfOwnerless } from "../listing.ts";
import type { Writer } from "../writer.ts";
import { PendingIdentity } from "./pending.ts";
import { creationFacts, readProjection, type ProjectionReads } from "./reads.ts";

/** How the node a relation reaches is attached: `parent` adopts it if it has no owner, and lists it when `listed`. */
type Attach = { parent: NodeId; listed: boolean };

/**
 * One copying. A node the readers yield is returned as itself when it is stored or shared, and copied
 * when it is a projection first reached. From a copy the recursion follows exactly four relations, in
 * order, never ownership alone: the definition endpoint, then the listed children, each copied with
 * everything it reaches before the next; the inline mentions; the association holders; the metanode.
 *
 * The copying's writes are split in two. What a copy is created with, and every later fact of a copy
 * made here (including initial reference listings in a new copy's own list), are creation facts in
 * commits the undo manager skips, so a copy another replica supports keeps its owner, listings and
 * relations through the creator's Undo. Every change to a node that existed before the command
 * (adoption of an existing ownerless node, a listing in an existing parent, a holder transfer) is an
 * ordinary write.
 */
export class Copier {
  readonly #writer: Writer;
  /** Copies made in this copying, by copy id base: a copy still pending is not current to `resolveAddress`. */
  readonly #copies = new Map<NodeId, NodeId>();
  readonly #reserved = new Map<NodeId, NodeId>();
  readonly #created = new Set<NodeId>();
  /** Stored nodes the copying reached and returned as themselves. */
  readonly #reached = new Set<NodeId>();
  readonly #reads = new Map<NodeId, ProjectionReads>();
  readonly #pending = new PendingIdentity();
  readonly #boundCopies = new Set<NodeId>();

  constructor(writer: Writer) {
    this.#writer = writer;
  }

  /** The address with every projection copied so far replaced by its copy, outermost parts first. */
  resolve(address: NodeAddress): NodeAddress {
    return resolveThrough(this.#writer.graph, this.#copies, address);
  }

  /** The copies this copying made, by copy id base. */
  copies(): ReadonlyMap<NodeId, NodeId> {
    return this.#copies;
  }

  /**
   * Copies the whole projection of a root, untouched siblings included, and attaches its copy to
   * `instance` as an owned, listed child. Everything the copying reaches is read first, on the state the
   * earlier contexts left.
   */
  copyRoot(root: Projected, instance: NodeId): void {
    this.#read(root);
    this.#visit(root, { parent: instance, listed: true });
  }

  /** A stored node this copying reached in place of a projection, or a copy it made. */
  reached(node: NodeId): boolean {
    return this.#reached.has(node) || this.#created.has(node);
  }

  #read(address: NodeAddress): void {
    const resolved = this.resolve(address);
    if (!isProjected(resolved) || this.#reads.has(copyId(resolved))) {
      return;
    }
    const reads = readProjection(this.#writer.graph, resolved);
    this.#reads.set(copyId(resolved), reads);
    for (const next of [
      reads.definition,
      ...reads.children,
      ...reads.inline,
      ...reads.tags.map((tag) => tag.tag),
      reads.homepage,
      reads.optionalFields,
      reads.fieldOptions,
      reads.fieldOptionSources,
      reads.searchExpression,
    ]) {
      if (next !== undefined) {
        this.#read(next);
      }
    }
    for (const { holder } of reads.holders) {
      this.#read(holder);
    }
  }

  #visit(address: NodeAddress, attach?: Attach): NodeId {
    const resolved = this.resolve(address);
    if (isProjected(resolved)) {
      return this.#copy(resolved, attach);
    }
    if (this.#created.has(resolved)) {
      if (attach) {
        this.#attachCopy(resolved, attach);
      }
    } else {
      this.#reached.add(resolved);
      if (attach?.listed) {
        if (this.#created.has(attach.parent)) {
          // Initial reference listings inside a newly created copy belong to its creation state
          // (`ALLOCATION`), so undoing the materializer never strips inherited references when
          // another replica's concurrent writes keep the copy alive.
          adoptIfOwnerless(this.#writer, resolved, attach.parent);
          if (!lists(this.#writer.graph, attach.parent, resolved)) {
            this.#establish([{ type: "listing", parent: attach.parent, id: resolved }]);
          }
        } else {
          addChild(this.#writer, attach.parent, resolved);
        }
      } else if (attach) {
        adoptIfOwnerless(this.#writer, resolved, attach.parent);
      }
    }
    return resolved;
  }

  /**
   * Creates the copy with its creation facts: its owner when it is known (the owner's copy or the stored
   * owner), and its listing by what attaches it. A projected owner not copied yet stays pending, and the
   * copy is allocated without an owner, since storage never names a projection.
   */
  #copy(address: Projected, attach: Attach | undefined): NodeId {
    const base = copyId(address);
    const reads = this.#reads.get(base);
    if (reads === undefined) {
      throw new Error(`projection ${base} was not read before it was reached`);
    }
    // Reserved first, so the copy's endpoint, projected tags, in-subtree config targets, and name can name their copies.
    for (const each of [reads.definition, ...reads.inline, ...reads.tags.map((tag) => tag.tag)]) {
      if (each !== undefined) {
        this.#reserve(each);
      }
    }
    for (const target of reads.remappedTargets) {
      const resolved = this.resolve(target);
      if (isProjected(resolved) && this.#reads.has(copyId(resolved))) {
        this.#reserve(resolved);
      }
    }
    const id = this.#reserve(address);
    const owner = reads.owner === undefined ? undefined : this.resolve(reads.owner);
    // A copy with no projected owner is adopted by what attaches it, as `addChild` adopts.
    const parent = owner === undefined ? attach?.parent : isProjected(owner) ? undefined : owner;
    const listedByParent = attach?.listed === true && attach.parent === parent;
    const bind =
      this.#isBoundInDerivedSubtree(address) ||
      (reads.owner === undefined && parent !== undefined && this.#boundCopies.has(parent));
    this.#writer.create([
      {
        ...creationFacts(
          reads,
          id,
          (each) => this.#idOf(each),
          (each) => this.#softIdOf(each),
        ),
        parent,
        boundOwner: bind && parent !== undefined ? parent : undefined,
        listed: listedByParent,
      },
    ]);
    this.#created.add(id);
    if (bind) {
      this.#boundCopies.add(id);
    }
    this.#copies.set(base, id);
    if (owner !== undefined && isProjected(owner)) {
      // Intentional difference from the reference system, for an owner never copied: the reference copy
      // keeps a ghost owner, so a later addChild lists it as a reference and a later materialization of
      // the owner binds it. A tree parent must exist, so the copy waits here and, with no owner copy by
      // the end of the copying, stays ownerless (a recorded deviation).
      this.#pending.awaitOwner(id, copyId(owner), bind);
    }
    const later: LaterFact[] =
      attach?.listed && !listedByParent ? [{ type: "listing", parent: attach.parent, id }] : [];
    this.#arrive(base, id, later);
    this.#establish(later);

    if (reads.definition !== undefined) {
      this.#visit(reads.definition, { parent: id, listed: false });
    }
    for (const child of reads.children) {
      this.#visit(child, { parent: id, listed: true });
    }
    for (const target of reads.inline) {
      this.#visit(target);
    }
    for (const { holder, subject } of reads.holders) {
      this.#associate(id, holder, subject);
    }
    for (const tag of reads.tags) {
      if (isProjected(this.resolve(tag.tag))) {
        this.#visit(tag.tag);
      }
    }
    if (reads.homepage !== undefined) {
      this.#ownDerivedContainer(id, reads.homepage, homepageId(id));
    }
    if (reads.optionalFields !== undefined) {
      this.#ownDerivedContainer(id, reads.optionalFields, optionalFieldsId(id));
    }
    if (reads.fieldOptions !== undefined) {
      this.#ownDerivedContainer(id, reads.fieldOptions, fieldOptionsId(id));
    }
    if (reads.fieldOptionSources !== undefined) {
      this.#ownDerivedContainer(id, reads.fieldOptionSources, fieldOptionSourcesId(id));
    }
    if (reads.searchExpression !== undefined) {
      this.#ownDerivedContainer(id, reads.searchExpression, searchExpressionId(id, "creation"));
    }
    return id;
  }

  /**
   * The projection `base` now has its copy `id`: each copy still pending on it moves under it, and each
   * record waiting for it as subject names it, filling only that endpoint.
   */
  #arrive(base: NodeId, id: NodeId, later: LaterFact[]): void {
    const { owned, records } = this.#pending.arrive(base);
    for (const copy of owned) {
      if (canChangeOwner(this.#writer.graph, copy.id, id)) {
        later.push({ type: "owner", id: copy.id, owner: id, ...(copy.bind ? { bind: true } : {}) });
      }
    }
    for (const { host, holder } of records) {
      later.push({ type: "relation", host, relation: { type: "assoc", subject: id, holder } });
    }
  }

  /** A copy made earlier in this copying, reached again: adopted when it has no owner, pending or known. */
  #attachCopy(copy: NodeId, { parent, listed }: Attach): void {
    const { graph } = this.#writer;
    const later: LaterFact[] = [];
    const ownerless = ownerOf(graph, copy) === undefined && !this.#pending.hasPendingOwner(copy);
    if (ownerless && canChangeOwner(graph, copy, parent)) {
      const bind = this.#boundCopies.has(parent);
      if (bind) {
        this.#boundCopies.add(copy);
      }
      later.push({ type: "owner", id: copy, owner: parent, ...(bind ? { bind: true } : {}) });
    }
    if (listed && !lists(graph, parent, copy)) {
      later.push({ type: "listing", parent, id: copy });
    }
    this.#establish(later);
  }

  /**
   * The holder goes to `host` for its subject, as `setAssociatedDataFor` assigns it. An existing holder
   * outside the boundary is transferred by ordinary writes, so Undo restores the pair it leaves. A holder
   * copy becomes the host's as `setOwner` makes it, guarded, an explicit assignment that cancels its
   * pending owner; its record is a creation fact. The subject is named, never followed: itself when stored
   * or shared, its copy when one exists, and pending until then.
   */
  #associate(host: NodeId, address: NodeAddress, subjectAddress: NodeAddress | undefined): void {
    const { graph } = this.#writer;
    const holder = this.#visit(address);
    const subject = subjectAddress === undefined ? undefined : this.resolve(subjectAddress);
    if (!this.#created.has(holder)) {
      if (subject !== undefined && !isProjected(subject)) {
        setAssociatedDataFor(this.#writer, host, subject, holder);
      }
      return;
    }
    const later: LaterFact[] = [];
    if (ownerOf(graph, holder) !== host && canChangeOwner(graph, holder, host)) {
      later.push({ type: "owner", id: holder, owner: host });
      this.#pending.cancelOwner(holder);
    }
    if (subject !== undefined && isProjected(subject)) {
      // Intentional difference from the reference system, for a subject never reached: the reference
      // keeps the association and copies the holder again while the subject resolves. Here the record
      // waits for the subject's copy, and with none by the end of the copying the holder copy keeps its
      // content and owner with no association record (a recorded deviation).
      this.#pending.awaitSubject(copyId(subject), { host, holder });
    } else if (subject !== undefined) {
      later.push({ type: "relation", host, relation: { type: "assoc", subject, holder } });
    }
    this.#establish(later);
  }

  /**
   * True when `address`'s source is a derived container or physically owned inside one within this
   * copying's root boundary. Pure source-graph property, independent of reference/original visit order.
   */
  #isBoundInDerivedSubtree(address: Projected): boolean {
    const { graph } = this.#writer;
    const rootSource = storedNode(address.root);
    const seen = new Set<NodeId>();
    for (
      let current: NodeId | undefined = storedNode(address);
      current !== undefined && current !== rootSource && !seen.has(current);
      current = ownerOf(graph, current)
    ) {
      if (
        isSearchExpressionContainer(graph, current) ||
        isHomepageContainer(graph, current) ||
        isOptionalFieldsContainer(graph, current) ||
        isFieldConfigContainer(graph, current)
      ) {
        return true;
      }
      seen.add(current);
    }
    return false;
  }

  /**
   * Copies a projected node's derived container under `targetId` so owned entries are cloned and
   * external references stay references.
   */
  #ownDerivedContainer(host: NodeId, container: Projected, targetId: NodeId): void {
    const resolved = this.resolve(container);
    if (!isProjected(resolved)) {
      return;
    }
    const base = copyId(resolved);
    if (!this.#reserved.has(base)) {
      this.#reserved.set(base, targetId);
    }
    this.#visit(resolved, { parent: host, listed: false });
  }

  /**
   * The copy id a projection takes: the first generation of its base this replica has not allocated, so
   * replicas with equal retirement views converge on one copy and a retired copy is never reused.
   * Lode's mechanism in place of the reference system's random ghost ids; it changes no serial result.
   */
  #reserve(address: NodeAddress): NodeId {
    const resolved = this.resolve(address);
    if (!isProjected(resolved)) {
      return resolved;
    }
    const base = copyId(resolved);
    const id = this.#reserved.get(base) ?? nextDerivedId(this.#writer.graph.store, base);
    this.#reserved.set(base, id);
    return id;
  }

  #idOf(address: NodeAddress): NodeId {
    const resolved = this.resolve(address);
    const id = isProjected(resolved) ? this.#reserved.get(copyId(resolved)) : resolved;
    if (id === undefined) {
      throw new Error(`projection ${copyId(resolved as Projected)} has no reserved copy id`);
    }
    return id;
  }

  /** Remaps a query or view config reference only when this copying creates its copy; otherwise keeps the stored node. */
  #softIdOf(address: NodeAddress): NodeId {
    const resolved = this.resolve(address);
    return isProjected(resolved) ? (this.#reserved.get(copyId(resolved)) ?? storedNode(resolved)) : resolved;
  }

  #establish(facts: readonly LaterFact[]): void {
    if (facts.length > 0) {
      this.#writer.establish(facts);
    }
  }
}
