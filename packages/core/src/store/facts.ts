// Purpose: Declares every fact a node's facts map holds by its concurrency shape, and is the only module that reads or writes that map.

import type { Delta, LoroMap, PeerID, Value } from "loro-crdt";
import type { DoneMappingRule, DoneRecord } from "../done/types.ts";
import type { FieldAutoInit, FieldCardinality, FieldDataType, FieldHideRule } from "../fields/types.ts";
import type { JournalDate } from "../journal/date.ts";
import type { NodeViewConfig } from "../views/view.ts";
import { peerOf, type CommandId } from "./command-id.ts";
import * as cmdContrib from "./command-contribution.ts";
import * as causal from "./causal-register.ts";
import { recordChange, type ChangeSet } from "./dependencies.ts";
import type { ReadableFacts } from "./facts-cache.ts";
import type { Kind, KindChange } from "./kinds.ts";
import type { NodeId } from "./node-id.ts";
import { parseRelationKey, relationKey, sameRelation, type Relation } from "./relations.ts";
import type { Store } from "./store.ts";
import * as tableDefaults from "./table-field-defaults.ts";
import * as tagEntryStore from "./tag-entries.ts";

/*
 * Choosing a fact's shape. A map key holds one value, the last writer's, and Undo puts back the value
 * the key held before the undone write, even over a later write by another replica. So a fact takes
 * the shape its writers need:
 *
 * - Creation fact: written by the node's allocation, in the commit Undo skips, and never again.
 *   Concurrent allocators of one NodeId resolve by last writer.
 * - Latch: set later in a commit Undo skips, to the same value by every writer, and never cleared.
 * - Contribution: a fact undoable commands write. One key per writer, read by one rule over
 *   every writer's key, so one replica's Undo withdraws its own key only. Keyed per peer when a peer's
 *   next write replaces its last; per command when the fact is a relation that removal deletes as
 *   observed, so a concurrent assertion, a key the remover never saw, survives.
 *
 * A rule that picks one writer takes the smallest peer: every choice among concurrent candidates takes
 * the smallest in its domain's order (`compareIds` for NodeIds, `compareTreeIds` for incarnations), so
 * replicas agree without coordinating.
 *
 * Two kinds of fact need more than a shape from this list:
 *
 * - Text a command edits is not a map value but a root text with character-level merge, as a name is
 *   (`store/text.ts`); a copy's initial text is a creation fact and its seeding a latch (`nameBase`,
 *   `nameSeeded`). So `creation.description` is the value a node is created with, never the slot later
 *   edits write.
 * - A value undoable commands set to different values, such as a done flag set and cleared, needs a
 *   recorded policy for how writers' values combine and what Undo restores before it becomes a
 *   contribution: `anyWriter` reads whether a key exists, so a writer's `false` would still read as set.
 */

const FACTS = "node:";
const DESCRIPTION = "description";
const JOURNAL_DATE = "journalDate";
const NAME_BASE = "nameBase";
const NAME_SEEDED = "nameSeeded";
const REAL = "real|";
const SUPPORT = "sup|";
const PERSONAL_VIEW = "view|user|";
const WORKSPACE_EDITOR = "editor|";

/**
 * The root map `node:<id>`, shared by every incarnation of the node, so concurrent creations of one
 * NodeId read one set of facts. Undefined for an id this replica never allocated: reading a root
 * container that was never written would add an empty one to this replica's snapshot.
 */
function factsOf(store: Store, id: NodeId): ReadableFacts | undefined {
  return store.has(id) ? store.facts.read(id, () => store.doc.getMap(`${FACTS}${id}`)) : undefined;
}

/** The facts map for a write; writes may precede the commit that indexes a new node. */
function writableFacts(store: Store, id: NodeId): LoroMap {
  store.facts.markDirty(id);
  return store.doc.getMap(`${FACTS}${id}`);
}

/** Sets a plain JSON value; facts never hold a container. */
function put(facts: LoroMap, key: string, value: unknown): void {
  facts.set(key, value as Value);
}

/** The node whose facts map a root container's name names, for readers of document events. */
export function factsHost(container: string): NodeId | undefined {
  return container.startsWith(FACTS) ? (container.slice(FACTS.length) as NodeId) : undefined;
}

function isBodyFact(key: string): boolean {
  return (
    key === DESCRIPTION || key === JOURNAL_DATE || key === NAME_BASE || key === NAME_SEEDED || key.startsWith(REAL)
  );
}

/** Records the read dependencies a changed map key may affect. Returns whether it carries support. */
export function recordFactChange(changes: ChangeSet, host: NodeId, key: string): boolean {
  if (key.startsWith(SUPPORT)) {
    recordChange(changes, host, "support");
    return true;
  }
  recordChange(changes, host, "node");
  if (isBodyFact(key)) {
    recordChange(changes, host, "body");
  }
  const relation = parseRelationKey(key);
  if (relation !== undefined) {
    recordChange(changes, relation.holder, "node");
    recordChange(changes, relation.subject, "node");
  }
  return false;
}

type CreationFact<T> = {
  read(store: Store, id: NodeId): T | undefined;
  /** Sets the fact in the facts map a creation writes. */
  set(facts: LoroMap, value: T): void;
};

/** `stores` says whether a value is stored at all; one that is not reads as absent. */
function creationFact<T>(key: string, stores: (value: T) => boolean = () => true): CreationFact<T> {
  return {
    read: (store, id) => factsOf(store, id)?.get(key) as T | undefined,
    set(facts, value) {
      if (stores(value)) {
        put(facts, key, value);
      }
    },
  };
}

/** The creation facts, by the field of `CreationFacts` that carries each. */
export const creation = {
  kind: creationFact<Kind>("kind"),
  tupleDefinitionId: creationFact<NodeId>("tupleDefinitionId"),
  tupleVertical: creationFact<boolean>("tupleVertical"),
  description: creationFact<string>(DESCRIPTION, (value) => value !== ""),
  journalDate: creationFact<JournalDate>(JOURNAL_DATE),
  sourceId: creationFact<NodeId>("sourceId"),
  /** Physical owner this node was co-created as a structural constituent of (presence follows that owner while it stays directly owned by it). */
  boundOwner: creationFact<NodeId>("boundOwner"),
  sharedView: creationFact<NodeViewConfig>("sharedView"),
  doneState: creationFact<DoneRecord>("doneState"),
  showCheckbox: creationFact<boolean>("showCheckbox"),
  doneStateMapping: creationFact<readonly DoneMappingRule[]>("doneStateMapping"),
  clearDoneStateMapping: creationFact<readonly DoneMappingRule[]>("clearDoneStateMapping"),
  fieldDataType: creationFact<FieldDataType>("fieldDataType"),
  fieldCardinality: creationFact<FieldCardinality>("fieldCardinality"),
  fieldRequired: creationFact<boolean>("fieldRequired"),
  fieldHide: creationFact<FieldHideRule>("fieldHide"),
  fieldAutocollect: creationFact<boolean>("fieldAutocollect"),
  fieldSourceSupertag: creationFact<NodeId>("fieldSourceSupertag"),
  fieldMinValue: creationFact<number>("fieldMinValue"),
  fieldMaxValue: creationFact<number>("fieldMaxValue"),
  fieldAutoInit: creationFact<FieldAutoInit>("fieldAutoInit"),
  /** The copied name a derived copy reads until its text is first written, marks included. */
  nameBase: creationFact<Delta<string>[]>(NAME_BASE),
};

type ValueOf<F> = F extends CreationFact<infer T> ? T : never;

/** The facts a node is created with, including per-entry creation tags and table field defaults gated by `!real`. */
export type CreationFacts = {
  id: NodeId;
  tags?: readonly tagEntryStore.TagEntryRecord[];
  tableFieldDefaults?: readonly tableDefaults.TableFieldDefaultRecord[];
  fieldNursery?: readonly tableDefaults.TableFieldDefaultRecord[];
} & {
  [K in keyof typeof creation]?: ValueOf<(typeof creation)[K]>;
};

/**
 * Writes what a creation establishes and nothing else: a concurrent creation of the same NodeId writes
 * equal facts, and neither ever clears a fact the other's later write set, nor a latch.
 */
export function writeCreationFacts(store: Store, facts: CreationFacts): void {
  const map = writableFacts(store, facts.id);
  for (const [field, fact] of Object.entries(creation) as [keyof typeof creation, CreationFact<unknown>][]) {
    const value = facts[field];
    if (value !== undefined) {
      fact.set(map, value);
    }
  }
  if (facts.tags !== undefined && facts.tags.length > 0) {
    tagEntryStore.writeTagBaseEntries(map, facts.tags);
  }
  if (facts.tableFieldDefaults !== undefined && facts.tableFieldDefaults.length > 0) {
    tableFieldDefaults.writeBase(map, facts.tableFieldDefaults);
  }
  if (facts.fieldNursery !== undefined && facts.fieldNursery.length > 0) {
    fieldNursery.writeBase(map, facts.fieldNursery);
  }
}

type Latch = {
  read(store: Store, id: NodeId): boolean;
  write(store: Store, id: NodeId): void;
};

function latch(key: string): Latch {
  return {
    read: (store, id) => factsOf(store, id)?.get(key) === true,
    write: (store, id) => writableFacts(store, id).set(key, true),
  };
}

/**
 * Whether the name text has been seeded from `nameBase`; from then on the text is the name. Make-real
 * sets none: `real` carries the name state of a node made real.
 */
export const nameSeeded = latch(NAME_SEEDED);

/** A contribution's read rule over every writer's key, in the order the keys are stored. */
type ReadRule<V, R> = (writers: Iterable<[PeerID, V]>) => R;

/** The fact holds while any writer's key exists. */
function anyWriter(writers: Iterable<[PeerID, unknown]>): boolean {
  return !writers[Symbol.iterator]().next().done;
}

type PeerContribution<A extends unknown[], R> = {
  read(store: Store, id: NodeId): R;
  /** Writes the key of `command`'s peer, replacing that peer's earlier value. */
  write(store: Store, id: NodeId, command: CommandId, ...args: A): void;
};

/** One key `<prefix><peer>` per writing peer, holding `value(command, ...args)`. */
function peerContribution<A extends unknown[], V extends Value, R>(
  prefix: string,
  value: (command: CommandId, ...args: A) => V,
  rule: ReadRule<V, R>,
): PeerContribution<A, R> {
  function* writers(store: Store, id: NodeId): Generator<[PeerID, V]> {
    const map = factsOf(store, id);
    for (const key of map?.keys() ?? []) {
      if (key.startsWith(prefix)) {
        yield [key.slice(prefix.length) as PeerID, map!.get(key) as V];
      }
    }
  }
  return {
    read: (store, id) => rule(writers(store, id)),
    write: (store, id, command, ...args) =>
      put(writableFacts(store, id), prefix + peerOf(command), value(command, ...args)),
  };
}

/**
 * Whether some command supports the node, its peer's key holding that peer's latest supporting command.
 * Rewriting the value a key already holds is no Loro operation, so a command counts only through its own id.
 */
const supportContribution = peerContribution(SUPPORT, (command) => command, anyWriter);
export const support = {
  read(store: Store, id: NodeId): boolean {
    store.reads.record(id, "support");
    return supportContribution.read(store, id);
  },
  write(store: Store, id: NodeId, command: CommandId): void {
    supportContribution.write(store, id, command);
  },
};

/**
 * Whether the node reads real: some peer stored its read state while it was not present. The value
 * never changes, so writing a key that is already there is no Loro operation and leaves the key with
 * the command that wrote it.
 */
export const real = peerContribution(REAL, () => true, anyWriter);

type CausalRegister<V> = {
  read(store: Store, id: NodeId): V | undefined;
  write(store: Store, id: NodeId, command: CommandId, value: V): void;
};

/**
 * Causal multi-writer register: each write observes and deletes visible predecessors so later edits
 * supersede earlier ones (even if a remote Undo restores a predecessor), while concurrent frontier
 * edits resolve deterministically via `compare` and Undo withdraws only that command's entry.
 */
function causalRegister<V>(
  prefix: string,
  compare?: (a: causal.CausalEntry<V>, b: causal.CausalEntry<V>) => number,
): CausalRegister<V> {
  return {
    read: (store, id) => causal.readCausalValue<V>(factsOf(store, id), prefix, compare),
    write: (store, id, command, value) => causal.writeCausalEntry(writableFacts(store, id), prefix, command, value),
  };
}

/**
 * Document-type transitions. Later observed assignments supersede predecessors; on the concurrent
 * frontier a non-search type (e.g. a Supertag conversion's `tagDef` or preserved `codeblock`) wins
 * over a competing search or plain clear, and Undo reveals the other concurrent conversion.
 */
export const kindEdits = causalRegister<KindChange>(
  "kind|",
  (a, b) =>
    Number(b.value.type === "kind") - Number(a.value.type === "kind") || causal.compareCommands(a.command, b.command),
);

/**
 * Mutable tuple field-definition endpoint for in-place `becomeTuple` conversions (`null` clears).
 * Reverts cleanly on Undo without mutating creation facts.
 */
export const tupleDefinitionEdits = causalRegister<NodeId | null>("tupleDef|");

/** Tuple presentation layout: `true` renders as a vertical outline tree, `false` (default) as a horizontal row. */
export const tupleVertical = causalRegister<boolean>("tupleVertical|");

/** Field definition data type (`plain` by default). */
export const fieldDataType = causalRegister<FieldDataType>("fieldType|");

/** Field definition cardinality (`single` by default). */
export const fieldCardinality = causalRegister<FieldCardinality>("fieldCard|");

/** Whether missing field values show a non-blocking required warning (`false` by default). */
export const fieldRequired = causalRegister<boolean>("fieldReq|");

/** Visibility condition for field tuples in normal instance outlines (`never` by default). */
export const fieldHide = causalRegister<FieldHideRule>("fieldHide|");

/** Whether an `options` field automatically collects values used in tuples (`true` by default). */
export const fieldAutocollect = causalRegister<boolean>("fieldAutoCol|");

/** Source supertag for `instance` ("Options from supertag") fields (`null` clears). */
export const fieldSourceSupertag = causalRegister<NodeId | null>("fieldSrcTag|");

/** Minimum numeric constraint for `number`/`integer` fields (`null` clears). */
export const fieldMinValue = causalRegister<number | null>("fieldMin|");

/** Maximum numeric constraint for `number`/`integer` fields (`null` clears). */
export const fieldMaxValue = causalRegister<number | null>("fieldMax|");

/** Auto-initialization rule executed when creating/initializing a field (`none` by default). */
export const fieldAutoInit = causalRegister<FieldAutoInit>("fieldAutoInit|");

/**
 * Causal active value pointer stored on `system.settingsTimezoneTuple` (`null` = explicit Auto,
 * `NodeId` = the real owned value node carrying the canonical IANA timezone name). Ensures
 * cross-origin and multi-replica Undo/Redo never resurrects a superseded timezone value.
 */
export const timezoneValue = causalRegister<NodeId | null>("tzVal|");

/** Shared default view configuration attached to any node (`null` explicitly clears to implicit Outline). */
export const sharedView = causalRegister<NodeViewConfig | null>("view|shared|");

/** Node completion state (`done` + `doneAt`). Causal frontier resolves concurrent toggles deterministically and isolates Undo per peer. */
export const doneState = causalRegister<DoneRecord>("done|");

/** Node checkbox display setting (`true` show, `false` hide, `null` clear to inherit from supertags). */
export const showCheckbox = causalRegister<boolean | null>("checkbox|");

/** Rules mapping checked state to/from field values (`null` clears). */
export const doneStateMapping = causalRegister<readonly DoneMappingRule[] | null>("doneMap|");

/** Rules mapping unchecked state to field values (`null` clears). */
export const clearDoneStateMapping = causalRegister<readonly DoneMappingRule[] | null>("doneClearMap|");

const fieldSetStorage: tableDefaults.FieldSetStorage = {
  readMap: factsOf,
  writeMap: writableFacts,
  includeBase: (store, host) => !real.read(store, host),
};

/**
 * CRDT-native Observed-Remove ordered table field defaults on a host: concurrent field adoptions
 * merge in deterministic Lamport/peer order, each replica's Undo withdraws only its own adoption,
 * and pruning/clearing tombstones only observed entries.
 */
export const tableFieldDefaults = tableDefaults.createOrderedFieldSet(fieldSetStorage);

/** CRDT-native Observed-Remove ordered field nursery on a supertag for ad-hoc fields created on its instances. */
export const fieldNursery = tableDefaults.createOrderedFieldSet(fieldSetStorage, {
  base: "fnurBase|",
  add: "fnurAdd|",
  del: "fnurDel|",
});

const workspaceEditorPrefix = (accountId: string): string => `${WORKSPACE_EDITOR}${encodeURIComponent(accountId)}|`;

/** Per-account workspace editor membership on the workspace root; drives multi-editor personal view policy. */
export const workspaceEditors = {
  read: (store: Store, root: NodeId, accountId: string): boolean =>
    causal.readCausalValue<boolean>(factsOf(store, root), workspaceEditorPrefix(accountId)) === true,
  readAll: (store: Store, root: NodeId): string[] =>
    causal
      .readAllCausalScopeEntries<boolean>(factsOf(store, root), WORKSPACE_EDITOR)
      .filter(([, active]) => active)
      .map(([scope]) => decodeURIComponent(scope))
      .sort(),
  write: (store: Store, root: NodeId, accountId: string, command: CommandId, active: boolean): void =>
    causal.writeCausalEntry(writableFacts(store, root), workspaceEditorPrefix(accountId), command, active),
};

const personalViewPrefix = (accountId: string): string => `${PERSONAL_VIEW}${encodeURIComponent(accountId)}|`;

/** Per-account personal view override attached to any node; independent of other accounts and shared default. */
export const personalView = {
  read: (store: Store, id: NodeId, accountId: string): NodeViewConfig | null | undefined =>
    causal.readCausalValue<NodeViewConfig | null>(factsOf(store, id), personalViewPrefix(accountId)),
  readAll: (store: Store, id: NodeId): NodeViewConfig[] =>
    causal
      .readAllCausalScopes<NodeViewConfig | null>(factsOf(store, id), PERSONAL_VIEW)
      .filter((value): value is NodeViewConfig => value !== null),
  write: (store: Store, id: NodeId, accountId: string, command: CommandId, value: NodeViewConfig | null): void =>
    causal.writeCausalEntry(writableFacts(store, id), personalViewPrefix(accountId), command, value),
  clearAll(store: Store, id: NodeId, command: CommandId): void {
    const facts = factsOf(store, id);
    if (facts && causal.keysWithPrefix(facts, PERSONAL_VIEW).length > 0) {
      causal.writeAllCausalScopes<NodeViewConfig | null>(writableFacts(store, id), PERSONAL_VIEW, command, null);
    }
  },
};

/**
 * CRDT-native Observed-Remove ordered tag membership on a node. Each add writes a fresh unique entry
 * with a strictly increasing Lamport order; each removal/clear tombstones only observed entries per
 * command, so concurrent adds survive removals and concurrent removals stay independently undoable.
 */
export const tagEntries = {
  read: (store: Store, host: NodeId): tagEntryStore.TagEntryRecord[] =>
    tagEntryStore.activeTagEntries(factsOf(store, host), !real.read(store, host)),
  add: (store: Store, host: NodeId, tag: NodeId, command: CommandId): string =>
    tagEntryStore.addTagEntry(writableFacts(store, host), tag, command, () => store.nextCommandSequence(command)),
  removeTarget: (store: Store, host: NodeId, tag: NodeId, command: CommandId): boolean => {
    const observed = tagEntries.read(store, host).filter((entry) => entry.tag === tag);
    return observed.length > 0 && tagEntryStore.removeTagEntries(writableFacts(store, host), observed, command);
  },
  clearObserved: (store: Store, host: NodeId, command: CommandId): boolean => {
    const observed = tagEntries.read(store, host);
    return observed.length > 0 && tagEntryStore.removeTagEntries(writableFacts(store, host), observed, command);
  },
};

/** Whether the node carries the entity flag. Add tag sets it, and no command clears it. */
export const entity = peerContribution("entity|", () => true, anyWriter);

type CommandContribution<R> = {
  /** Every record the host stores, whoever wrote it. */
  read(store: Store, host: NodeId): cmdContrib.CommandRecord<R>[];
  /**
   * Asserts `record` for `command`: deletes the keys of the same record this peer wrote earlier, so
   * sequential commands leave one key per peer, then writes the command's own key.
   */
  write(store: Store, host: NodeId, record: R, command: CommandId): void;
  /** Removes the records the caller observed; a record written concurrently elsewhere survives. */
  remove(store: Store, host: NodeId, observed: readonly cmdContrib.CommandRecord<R>[]): void;
};

/** A fresh key per asserting command; `changed` updates what is derived from the host's records. */
function commandContribution<R>(
  codec: cmdContrib.RecordCodec<R>,
  changed: (store: Store, host: NodeId) => void,
): CommandContribution<R> {
  return {
    read: (store, host) => cmdContrib.readCommandRecords(factsOf(store, host), codec),
    write(store, host, record, command) {
      cmdContrib.writeCommandRecord(writableFacts(store, host), codec, record, command);
      changed(store, host);
    },
    remove(store, host, observed) {
      cmdContrib.removeCommandRecords(writableFacts(store, host), observed);
      changed(store, host);
    },
  };
}

/**
 * The metanode pointers and associations a host holds. Storage retains competing records; graph readers
 * select one effective metanode and one holder per subject. A command that creates a node writes its
 * records toward it with the allocation, where Undo keeps them; every other write is undoable. The
 * holder index is updated at once, so reads before the commit already see a write.
 */
export const relationRecords = commandContribution<Relation>(
  { key: relationKey, parse: parseRelationKey, same: sameRelation },
  (store, host) => store.holders.reindex(host),
);
