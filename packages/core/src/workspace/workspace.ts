// Purpose: Composes the editor's workspace commands, history, notifications, and replica lifecycle.

import type { ImportStatus, UndoManager } from "loro-crdt";
import { createSupertag } from "../commands/tags.ts";
import { Notifications, type ChangeListener, type TrackedRead } from "../events/notifications.ts";
import type { Graph } from "../graph/graph.ts";
import type { SystemNodes } from "../graph/system-nodes.ts";
import { History } from "../history/history.ts";
import type { NodeAddress } from "../projection/address.ts";
import type { NodeChanges } from "../store/dependencies.ts";
import { newDocId, type DocId } from "../store/doc-id.ts";
import { indexChanges } from "../store/index-changes.ts";
import type { CommandOrigin } from "../store/origins.ts";
import { Store } from "../store/store.ts";
import { newUndoManager } from "../store/undo.ts";
import { withCommandScope, type Command } from "./command-scope.ts";
import { genesis, readGenesis } from "./genesis.ts";
import { addJournalDefaultTag } from "./journal-defaults.ts";
import type { Outline } from "./outline.ts";
import { reserveLocalPeer, type PeerLeaseAuthority } from "./peers.ts";
import { WorkspaceReads } from "./reads.ts";
import {
  coversVersion,
  Replication,
  type WorkspaceSnapshot,
  type WorkspaceUpdate,
  type WorkspaceVersion,
} from "./replication.ts";

type WorkspaceCreation = { name?: string; authority?: PeerLeaseAuthority };

/** One editable replica. Public writes complete atomically for subscribers, including Undo/Redo. */
export class Workspace extends WorkspaceReads {
  readonly id: DocId;
  readonly system: SystemNodes;
  readonly #graph: Graph;
  readonly #history: History;
  readonly #undo: UndoManager;
  readonly #notifications: Notifications;
  readonly #replication: Replication;
  #closed = false;

  private constructor(
    store: Store,
    peer: bigint,
    authority: PeerLeaseAuthority,
    snapshot?: WorkspaceSnapshot,
    initialUpdates?: readonly WorkspaceUpdate[],
  ) {
    super();
    const { id, system } = readGenesis(store.doc);
    this.id = id;
    this.system = system;
    this.#graph = { store, system };
    this.#replication = new Replication(store.doc, id, peer, authority, snapshot, initialUpdates);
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

  /**
   * Creates a standard user workspace initialized with the starter `#day` supertag bound as the
   * default day journal tag (matching the reference system's starter personal workspace). Runs
   * under automation origin so device Undo starts empty, while `Workspace.create` stays blank.
   */
  static createDefault(peer: bigint, options: WorkspaceCreation = {}): Workspace {
    const workspace = Workspace.create(peer, options);
    try {
      workspace.#history.command((writer) => {
        const dayTag = createSupertag(writer, "day");
        addJournalDefaultTag(writer, "day", dayTag);
      }, "automation");
      return workspace;
    } catch (error) {
      workspace.close();
      throw error;
    }
  }

  /** Opens a full snapshot, optionally replaying durable updates before reserving the local peer. */
  static open(
    snapshot: WorkspaceSnapshot,
    peer: bigint,
    authority: PeerLeaseAuthority = reserveLocalPeer,
    initialUpdates?: readonly WorkspaceUpdate[],
  ): Workspace {
    const doc = Store.newDoc();
    let store: Store | undefined;
    try {
      doc.import(snapshot.bytes);
      store = new Store(doc);
      return new Workspace(store, peer, authority, snapshot, initialUpdates);
    } catch (error) {
      if (store === undefined) {
        doc.free();
      } else {
        store.close();
      }
      throw error;
    }
  }

  protected override committedGraph(): Graph {
    this.#requireCommitted();
    return this.#graph;
  }

  changedSearchIndexNodes(since: WorkspaceVersion): NodeChanges | undefined {
    this.#requireCommitted();
    return coversVersion(this.version(), since) ? indexChanges(this.#graph.store, since.version) : undefined;
  }

  /** Reads dependencies now, and calls the listener on subsequent changes that affect that read. */
  subscribeOutline(address: NodeAddress, listener: (outline: Outline) => void): () => void {
    this.#requireCommitted();
    return this.#notifications.subscribeRead(() => this.readOutline(address), listener);
  }

  /** Captures exact store dependencies for `read` and notifies `listener` only when a committed change affects them. */
  subscribeRead<T>(read: () => T, listener: (value: T) => void): () => void {
    this.#requireCommitted();
    return this.#notifications.subscribeRead(read, listener);
  }

  /** Creates a cached, lazy dependency-tracked read handle compatible with external-store subscriptions. */
  trackRead<T>(read: () => T, equals?: (previous: T, next: T) => boolean): TrackedRead<T> {
    this.#requireCommitted();
    return this.#notifications.trackRead(read, equals);
  }

  /** Reports the union of changed node channels after an operation, even if a projection reads the same result. */
  subscribeChanges(listener: ChangeListener): () => void {
    this.#requireCommitted();
    return this.#notifications.subscribe(listener);
  }

  /** Runs a synchronous interactive editor command with one history step and one publication boundary. */
  execute<Args extends readonly unknown[], Result>(
    command: Command<Args, Result> & (Extract<NoInfer<Result>, PromiseLike<unknown>> extends never ? unknown : never),
    ...args: Args
  ): Result {
    return this.executeWithOrigin("user", command, ...args);
  }

  /** Runs a synchronous automation command (excluded from device Undo) with one publication boundary. */
  executeAutomation<Args extends readonly unknown[], Result>(
    command: Command<Args, Result> & (Extract<NoInfer<Result>, PromiseLike<unknown>> extends never ? unknown : never),
    ...args: Args
  ): Result {
    return this.executeWithOrigin("automation", command, ...args);
  }

  /** Runs a synchronous command under the specified origin (`"user"` or `"automation"`). */
  executeWithOrigin<Args extends readonly unknown[], Result>(
    origin: CommandOrigin,
    command: Command<Args, Result> & (Extract<NoInfer<Result>, PromiseLike<unknown>> extends never ? unknown : never),
    ...args: Args
  ): Result {
    this.#requireOpen();
    return this.#notifications.run(() =>
      this.#history.command((writer) => withCommandScope(writer, (scope) => command(scope, ...args)), origin),
    );
  }

  /** Coalesces subsequent commands into one undo/redo step until the returned disposer runs or history moves. */
  beginUndoGroup(): () => void {
    this.#requireOpen();
    return this.#history.beginUndoGroup();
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
