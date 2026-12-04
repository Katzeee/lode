// Purpose: Composes the editor's workspace reads, commands, history, notifications and replica lifecycle.

import { VersionVector, type ImportStatus, type UndoManager } from "loro-crdt";
import { runCommand, type Command } from "../commands/run.ts";
import { Notifications, type ChangeListener } from "../events/notifications.ts";
import type { Graph } from "../graph/graph.ts";
import type { SystemNodes } from "../graph/system-nodes.ts";
import { History } from "../history/history.ts";
import type { NodeAddress } from "../projection/address.ts";
import { newDocId, type DocId } from "../store/doc-id.ts";
import { Store } from "../store/store.ts";
import { newUndoManager } from "../store/undo.ts";
import { genesis, readGenesis } from "./genesis.ts";
import { readOutline, type Outline } from "./outline.ts";
import { reservePeer } from "./peers.ts";

export type WorkspaceVersion = { readonly id: DocId; readonly version: Uint8Array };
export type WorkspaceUpdate = { readonly id: DocId; readonly update: Uint8Array };

/** One editable replica. Public writes complete atomically for subscribers, including Undo/Redo. */
export class Workspace {
  readonly id: DocId;
  readonly system: SystemNodes;
  readonly #graph: Graph;
  readonly #history: History;
  readonly #undo: UndoManager;
  readonly #notifications: Notifications;
  readonly #releasePeer: () => void;
  #closed = false;

  private constructor(store: Store, peer: bigint) {
    const { id, system } = readGenesis(store.doc);
    this.id = id;
    this.system = system;
    this.#graph = { store, system };
    this.#releasePeer = reservePeer(store.doc, id, peer);
    let undo: UndoManager | undefined;
    try {
      undo = newUndoManager(store.doc);
      this.#undo = undo;
      this.#history = new History(this.#graph, undo);
      this.#notifications = new Notifications(store);
    } catch (error) {
      this.#releasePeer();
      undo?.free();
      throw error;
    }
  }

  static create(peer: bigint, id: DocId = newDocId()): Workspace {
    const store = genesis(id);
    try {
      return new Workspace(store, peer);
    } catch (error) {
      store.close();
      throw error;
    }
  }

  /** Opens a full snapshot. A reused peer must open history that includes its previous writes. */
  static open(snapshot: Uint8Array, peer: bigint): Workspace {
    const doc = Store.newDoc();
    let store: Store | undefined;
    try {
      doc.import(snapshot);
      store = new Store(doc);
      return new Workspace(store, peer);
    } catch (error) {
      if (store === undefined) {
        doc.free();
      } else {
        store.close();
      }
      throw error;
    }
  }

  readOutline(address: NodeAddress): Outline {
    this.#requireCommitted();
    return readOutline(this.#graph, address);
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
    return this.#notifications.run(() => runCommand(this.#history, command, ...args));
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

  snapshot(): Uint8Array {
    this.#requireCommitted();
    return this.#graph.store.doc.export({ mode: "snapshot" });
  }

  version(): WorkspaceVersion {
    this.#requireCommitted();
    const version = this.#graph.store.doc.oplogVersion();
    try {
      return { id: this.id, version: version.encode() };
    } finally {
      version.free();
    }
  }

  exportUpdates(since: WorkspaceVersion): WorkspaceUpdate {
    this.#requireCommitted();
    this.#requireSameWorkspace(since.id);
    const from = VersionVector.decode(since.version);
    try {
      return { id: this.id, update: this.#graph.store.doc.export({ mode: "update", from }) };
    } finally {
      from.free();
    }
  }

  importUpdates(update: WorkspaceUpdate): ImportStatus {
    this.#requireOpen();
    this.#requireSameWorkspace(update.id);
    return this.#notifications.run(() => this.#graph.store.doc.import(update.update));
  }

  close(): void {
    if (!this.#closed) {
      this.#notifications.requireIdle();
      this.#releasePeer();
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

  #requireSameWorkspace(id: DocId): void {
    if (id !== this.id) {
      throw new Error("updates can only be exchanged between replicas of the same workspace");
    }
  }
}
