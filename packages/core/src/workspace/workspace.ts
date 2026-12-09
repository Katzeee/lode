// Purpose: Composes the editor's workspace reads, commands, history, notifications and replica lifecycle.

import type { ImportStatus, UndoManager } from "loro-crdt";
import { readDoneState, readDoneStateMapping } from "../done/reads.ts";
import type { EffectiveDoneMapping, EffectiveDoneState } from "../done/types.ts";
import { Notifications, type ChangeListener } from "../events/notifications.ts";
import type { Graph } from "../graph/graph.ts";
import { canNavigateTo } from "../graph/navigation.ts";
import type { OptionalFieldEntry } from "../graph/optional-fields.ts";
import type { SystemNodes } from "../graph/system-nodes.ts";
import { History } from "../history/history.ts";
import type { JournalDate, JournalGranularity } from "../journal/date.ts";
import { offersTextTagging, offersTypedTag } from "../operations/tag-guards.ts";
import type { NodeAddress } from "../projection/address.ts";
import {
  readAvailableOptionalFields,
  readCandidateFields,
  readSupertagOptionalFields,
} from "../projection/optional-fields.ts";
import { stableNodeId } from "../projection/resolve.ts";
import { readLiveSearch, type LiveSearch, type SearchOptions } from "../search/reads.ts";
import { newDocId, type DocId } from "../store/doc-id.ts";
import { support, workspaceEditors } from "../store/facts.ts";
import { Store } from "../store/store.ts";
import { newUndoManager } from "../store/undo.ts";
import { readNodeView, readViewItems, type NodeViewItems } from "../views/reads.ts";
import type { EffectiveNodeView } from "../views/view.ts";
import { readAncestors } from "./ancestors.ts";
import { withCommandScope, type Command } from "./command-scope.ts";
import { genesis, readGenesis } from "./genesis.ts";
import { readSupertagHomepage, type SupertagHomepage } from "./homepage.ts";
import { adjacentJournalDate, findAdjacentJournalPart, findJournalPart, readJournalDate } from "./journal.ts";
import { readJournalDefaultTags } from "./journal-defaults.ts";
import { readNavigation, type NavigationList } from "./navigation.ts";
import { readNodeHeader, readOutline, readSidebarRows, type NodeHeader, type Outline } from "./outline.ts";
import { reserveLocalPeer, type PeerLeaseAuthority } from "./peers.ts";
import {
  coversVersion,
  Replication,
  type WorkspaceSnapshot,
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "./replication.ts";
import type { NodeReference } from "../store/reference.ts";
import {
  readPublishedSupertags,
  readSearchIndexRecord,
  readTextTagSuggestions,
  type SearchEntry,
  type SearchIndexRecord,
  type TextTagSuggestions,
} from "./search.ts";
import { indexChanges } from "../store/index-changes.ts";
import type { NodeChanges } from "../store/dependencies.ts";
import type { NodeId } from "../store/node-id.ts";

type WorkspaceCreation = { name?: string; authority?: PeerLeaseAuthority };

/** One editable replica. Public writes complete atomically for subscribers, including Undo/Redo. */
export class Workspace {
  readonly id: DocId;
  readonly system: SystemNodes;
  readonly #graph: Graph;
  readonly #history: History;
  readonly #undo: UndoManager;
  readonly #notifications: Notifications;
  readonly #replication: Replication;
  #closed = false;

  private constructor(store: Store, peer: bigint, authority: PeerLeaseAuthority, snapshot?: WorkspaceSnapshot) {
    const { id, system } = readGenesis(store.doc);
    this.id = id;
    this.system = system;
    this.#graph = { store, system };
    this.#replication = new Replication(store.doc, id, peer, authority, snapshot);
    let undo: UndoManager | undefined;
    try {
      undo = newUndoManager(store.doc);
      this.#undo = undo;
      this.#history = new History(this.#graph, undo);
      this.#notifications = new Notifications(store);
    } catch (error) {
      this.#replication.close();
      undo?.free();
      throw error;
    }
  }

  static create(peer: bigint, { name, authority = reserveLocalPeer }: WorkspaceCreation = {}): Workspace {
    const store = genesis(newDocId(), name);
    try {
      return new Workspace(store, peer, authority);
    } catch (error) {
      store.close();
      throw error;
    }
  }

  /** Opens a full snapshot. A reused peer must load its previous history under the same lease. */
  static open(snapshot: WorkspaceSnapshot, peer: bigint, authority: PeerLeaseAuthority = reserveLocalPeer): Workspace {
    const doc = Store.newDoc();
    let store: Store | undefined;
    try {
      doc.import(snapshot.bytes);
      store = new Store(doc);
      return new Workspace(store, peer, authority, snapshot);
    } catch (error) {
      if (store === undefined) {
        doc.free();
      } else {
        store.close();
      }
      throw error;
    }
  }

  readNodeHeader(address: NodeAddress): NodeHeader {
    this.#requireCommitted();
    return readNodeHeader(this.#graph, address);
  }

  /** The exact NodeId this address holds now or will allocate on next materialization (generation-aware). */
  readStableId(address: NodeAddress): NodeId {
    this.#requireCommitted();
    return stableNodeId(this.#graph, address);
  }

  /**
   * Physical owners, nearest first, excluding the subject and stopping at Home, Schema, Trash or
   * the workspace root. After deletion this can lead to Trash. Keep the last path for former owners.
   */
  readAncestors(address: NodeAddress): NodeId[] {
    this.#requireCommitted();
    return readAncestors(this.#graph, address);
  }

  readJournalDate(address: NodeAddress): JournalDate | undefined {
    this.#requireCommitted();
    return readJournalDate(this.#graph, address);
  }

  adjacentJournalDate(address: NodeAddress, offset: number): JournalDate | undefined {
    this.#requireCommitted();
    return adjacentJournalDate(this.#graph, address, offset);
  }

  findAdjacentJournalPart(address: NodeAddress, offset: number): NodeId | undefined {
    this.#requireCommitted();
    return findAdjacentJournalPart(this.#graph, address, offset);
  }

  /** Configured refs in application order, including refs whose target no longer holds the role. */
  readJournalDefaultTags(granularity: JournalGranularity): NodeId[] {
    this.#requireCommitted();
    return readJournalDefaultTags(this.#graph, granularity);
  }

  findJournalPart(date: string, granularity?: JournalGranularity): NodeId | undefined {
    this.#requireCommitted();
    return findJournalPart(this.#graph, date, granularity);
  }

  readNavigation(list: NavigationList): NodeReference[] {
    this.#requireCommitted();
    return readNavigation(this.#graph, list);
  }

  canNavigateTo(node: NodeId): boolean {
    this.#requireCommitted();
    return canNavigateTo(this.#graph, node);
  }

  readPublishedSupertags(): SearchEntry[] {
    this.#requireCommitted();
    return readPublishedSupertags(this.#graph);
  }

  readLiveSearch(address: NodeAddress, options?: SearchOptions): LiveSearch | undefined {
    this.#requireCommitted();
    return readLiveSearch(this.#graph, address, options);
  }

  readNodeView(address: NodeAddress, accountId?: string): EffectiveNodeView {
    this.#requireCommitted();
    return readNodeView(this.#graph, address, accountId);
  }

  /** Registered editor account ids for this workspace, in deterministic sorted order. */
  readWorkspaceEditors(): string[] {
    this.#requireCommitted();
    return workspaceEditors.readAll(this.#graph.store, this.system.root);
  }

  /**
   * Matches the reference system's `shouldCreateUserView()`: personal view overrides apply only when
   * 2 or more editors collaborate in a workspace; single-user workspaces edit shared defaults directly.
   */
  usesPersonalViews(): boolean {
    return this.readWorkspaceEditors().length >= 2;
  }

  readViewItems(address: NodeAddress, accountId?: string, options?: SearchOptions): NodeViewItems {
    this.#requireCommitted();
    return readViewItems(this.#graph, address, accountId, options);
  }

  readSupertagHomepage(address: NodeAddress, accountId?: string): SupertagHomepage | undefined {
    this.#requireCommitted();
    return readSupertagHomepage(this.#graph, address, accountId);
  }

  readSupertagOptionalFields(address: NodeAddress): OptionalFieldEntry[] {
    this.#requireCommitted();
    return readSupertagOptionalFields(this.#graph, address);
  }

  readAvailableOptionalFields(address: NodeAddress): OptionalFieldEntry[] {
    this.#requireCommitted();
    return readAvailableOptionalFields(this.#graph, address);
  }

  readCandidateFields(address: NodeAddress): NodeId[] {
    this.#requireCommitted();
    return readCandidateFields(this.#graph, address);
  }

  readDoneState(address: NodeAddress): EffectiveDoneState {
    this.#requireCommitted();
    return readDoneState(this.#graph, address);
  }

  readDoneStateMapping(address: NodeAddress): EffectiveDoneMapping {
    this.#requireCommitted();
    return readDoneStateMapping(this.#graph, address);
  }

  /** Whether the text classifier can create a tag here, or offer an existing candidate. */
  canTagFromText(host: NodeAddress, tag?: NodeId): boolean {
    this.#requireCommitted();
    return tag === undefined ? offersTextTagging(this.#graph, host) : offersTypedTag(this.#graph, host, tag);
  }

  /** Filters indexed candidates against one committed outline view before limiting the result. */
  readTextTagSuggestions(host: NodeAddress, matches: Iterable<SearchEntry>, limit: number): TextTagSuggestions {
    this.#requireCommitted();
    return readTextTagSuggestions(this.#graph, host, matches, limit);
  }

  searchIndexNodes(): IterableIterator<NodeId> {
    this.#requireCommitted();
    return this.#graph.store.ownership.ids();
  }

  readSearchIndexRecord(node: NodeId): SearchIndexRecord {
    this.#requireCommitted();
    return readSearchIndexRecord(this.#graph, node);
  }

  /** Direct support as observed by index dependencies, independent of the supporting command's identity. */
  readSearchIndexSupport(node: NodeId): boolean {
    this.#requireCommitted();
    return support.read(this.#graph.store, node);
  }

  changedSearchIndexNodes(since: WorkspaceVersion): NodeChanges | undefined {
    this.#requireCommitted();
    return coversVersion(this.version(), since) ? indexChanges(this.#graph.store, since.version) : undefined;
  }

  readOutline(address: NodeAddress): Outline {
    this.#requireCommitted();
    return readOutline(this.#graph, address);
  }

  readSidebarRows(address: NodeAddress): Outline["rows"] {
    this.#requireCommitted();
    return readSidebarRows(this.#graph, address);
  }

  /** Reads dependencies now, and calls the listener on subsequent changes that affect that read. */
  subscribeOutline(address: NodeAddress, listener: (outline: Outline) => void): () => void {
    this.#requireCommitted();
    return this.#notifications.subscribeRead(() => this.readOutline(address), listener);
  }

  /** Reports the union of changed node channels after an operation, even if a projection reads the same result. */
  subscribeChanges(listener: ChangeListener): () => void {
    this.#requireCommitted();
    return this.#notifications.subscribe(listener);
  }

  /** Runs a synchronous editor command with one history step and one publication boundary. */
  execute<Args extends readonly unknown[], Result>(
    command: Command<Args, Result> & (Extract<NoInfer<Result>, PromiseLike<unknown>> extends never ? unknown : never),
    ...args: Args
  ): Result {
    this.#requireOpen();
    return this.#notifications.run(() =>
      this.#history.command((writer) => withCommandScope(writer, (scope) => command(scope, ...args))),
    );
  }

  canUndo(): boolean {
    this.#requireCommitted();
    return this.#history.canUndo();
  }

  canRedo(): boolean {
    this.#requireCommitted();
    return this.#history.canRedo();
  }

  undo(): boolean {
    this.#requireOpen();
    return this.#notifications.run(() => this.#history.undo());
  }

  redo(): boolean {
    this.#requireOpen();
    return this.#notifications.run(() => this.#history.redo());
  }

  /** Captures applied history and received updates that still await dependencies. */
  snapshot(): WorkspaceSnapshot {
    this.#requireCommitted();
    return this.#replication.snapshot();
  }

  version(): WorkspaceVersion {
    this.#requireCommitted();
    return this.#replication.version();
  }

  exportUpdates(since: WorkspaceVersion): WorkspaceUpdate {
    this.#requireCommitted();
    return this.#replication.exportUpdates(since);
  }

  importUpdates(update: WorkspaceUpdate): ImportStatus {
    this.#requireOpen();
    return this.#notifications.run(() => this.#replication.importUpdates(update));
  }

  close(): void {
    if (!this.#closed) {
      this.#notifications.requireIdle();
      this.#replication.close();
      this.#notifications.close();
      this.#undo.free();
      this.#graph.store.close();
      this.#closed = true;
    }
  }

  #requireOpen(): void {
    if (this.#closed) {
      throw new Error("the workspace replica is closed");
    }
  }

  #requireCommitted(): void {
    this.#requireOpen();
    this.#notifications.requireCommitted();
  }
}
