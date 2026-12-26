// Purpose: Runs commands as single undo steps over their Loro undo items, evicts whole commands, and keeps Trash occurrences of the nodes an undone command created.

import type { UndoManager } from "loro-crdt";
import type { Graph } from "../graph/graph.ts";
import { lists } from "../graph/occurrences.ts";
import { createWriter, type Writer } from "../operations/writer.ts";
import { nextCommandId } from "../store/command-id.ts";
import { insertListing } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";
import { AUTOMATION_ROLLBACK, commitOriginOf, HISTORY, type CommandOrigin } from "../store/origins.ts";
import { UNBOUNDED_UNDO_STEPS } from "../store/undo.ts";

/**
 * One command's undo step: how many Loro items Undo and Redo each consume, and the nodes it created,
 * in allocation order. The counts differ once a remote write empties an item: inverting it returns
 * false and pushes nothing, so each direction counts the pushes the other one causes.
 */
type Entry = { undo: number; redo: number; readonly created: NodeId[] };

type Direction = "undo" | "redo";

/** Loro undo items the history keeps by default; whole commands are dropped past it. */
const CAPACITY = 1000;

/**
 * The command history of one replica. A command that allocates spans several Loro undo items, since
 * an excluded commit ends the item before it; the history keeps its own stacks of whole commands, and
 * Undo or Redo consumes every item of one. Items are counted through `onPush`, which never fires for
 * an import. The created lists live on the entries, never in Loro item metadata, which loro-crdt
 * 1.17.1 misaligns once it trims past its limit.
 */
export class History {
  readonly #graph: Graph;
  readonly #manager: UndoManager;
  readonly #capacity: number;
  readonly #undoStack: Entry[] = [];
  readonly #redoStack: Entry[] = [];
  /** Whether a command, Undo or Redo runs, through its Trash commit and stack updates. */
  #busy = false;
  #counting = false;
  #pushes = 0;
  /** Items of dropped commands still at the bottom of Loro's undo stack. */
  #stale = 0;
  /** Whether Loro's limit is lowered for the running command's first push. */
  #lowered = false;
  /** Active coalescing group token and its shared stack entry, if any. */
  #groupToken: symbol | undefined;
  #groupEntry: Entry | undefined;

  constructor(graph: Graph, manager: UndoManager, capacity = CAPACITY) {
    this.#graph = graph;
    this.#manager = manager;
    this.#capacity = capacity;
    manager.setMaxUndoSteps(UNBOUNDED_UNDO_STEPS);
    manager.setOnPush(() => {
      if (this.#counting) {
        this.#pushes++;
      }
      // This push trimmed the stale items; a lowered limit affects only the next push.
      if (this.#lowered) {
        this.#raiseLimit();
        this.#stale = 0;
      }
      return { value: null, cursors: [] };
    });
  }

  /**
   * Runs `body` as one command and records it as one undo step when `origin` is `"user"` and it
   * wrote anything. Automation commands (`origin: "automation"`) run through the same writer and
   * guards but commit under `auto:` so the undo manager excludes them; a throwing automation command
   * reverts the document to its pre-command frontiers so no partial write survives.
   */
  command<T>(body: (writer: Writer) => T, origin: CommandOrigin = "user"): T {
    return this.#exclusive(() => this.#command(body, origin));
  }

  #command<T>(body: (writer: Writer) => T, origin: CommandOrigin): T {
    const { store } = this.#graph;
    const { doc } = store;
    const isAutomation = origin === "automation";
    const commitOrigin = commitOriginOf(origin);
    const beforeFrontiers = isAutomation ? doc.frontiers() : undefined;
    const command = nextCommandId(doc);
    const entry: Entry = { undo: 0, redo: 0, created: [] };
    const { writer, finish } = createWriter(this.#graph, command, entry.created);
    if (!isAutomation) {
      this.#lowerLimitForStale();
    }
    let failure: { error: unknown } | undefined;
    let result: T | undefined;
    entry.undo = this.#countPushes(() => {
      store.withCommandOrigin(commitOrigin, () => {
        try {
          result = body(writer);
          if (isPromiseLike(result)) {
            // A continuation may reject when it encounters the expired writer.
            void Promise.resolve(result).catch(() => {});
            throw new TypeError("workspace commands must finish synchronously");
          }
        } catch (error) {
          failure = { error };
        } finally {
          finish();
        }
        doc.commit({ origin: commitOrigin });
      });
    });
    // A command that pushed nothing leaves the stale items for the next one.
    if (this.#lowered) {
      this.#raiseLimit();
    }
    if (failure !== undefined) {
      if (isAutomation) {
        if (beforeFrontiers !== undefined && doc.cmpWithFrontiers(beforeFrontiers) !== 0) {
          doc.revertTo(beforeFrontiers);
          doc.commit({ origin: AUTOMATION_ROLLBACK });
        }
      } else if (entry.undo > 0) {
        this.#invert(entry, "undo");
        this.#manager.clearRedo();
        this.#redoStack.length = 0;
      }
      throw failure.error;
    }
    if (!isAutomation && entry.undo > 0) {
      if (
        this.#groupToken !== undefined &&
        this.#groupEntry !== undefined &&
        this.#undoStack.at(-1) === this.#groupEntry
      ) {
        this.#groupEntry.undo += entry.undo;
        this.#groupEntry.created.push(...entry.created);
      } else {
        this.#undoStack.push(entry);
        if (this.#groupToken !== undefined) {
          this.#groupEntry = entry;
        }
      }
      this.#redoStack.length = 0;
      this.#evict();
    }
    return result as T;
  }

  /** Coalesces subsequent commands into one undo/redo entry until the returned disposer runs or history moves. */
  beginUndoGroup(): () => void {
    const token = Symbol("undo-group");
    this.#groupToken = token;
    this.#groupEntry = undefined;
    return () => {
      if (this.#groupToken === token) {
        this.#groupToken = undefined;
        this.#groupEntry = undefined;
      }
    };
  }

  canUndo(): boolean {
    return this.#undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.#redoStack.length > 0;
  }

  /** Undoes the latest command whole; an entry whose inverse pushed nothing leaves no Redo. */
  undo(): boolean {
    return this.#exclusive(() => {
      this.#groupToken = undefined;
      this.#groupEntry = undefined;
      const entry = this.#undoStack.pop();
      if (entry === undefined) {
        return false;
      }
      this.#invert(entry, "undo");
      if (entry.redo > 0) {
        this.#redoStack.push(entry);
      }
      return true;
    });
  }

  redo(): boolean {
    return this.#exclusive(() => {
      this.#groupToken = undefined;
      this.#groupEntry = undefined;
      const entry = this.#redoStack.pop();
      if (entry === undefined) {
        return false;
      }
      this.#invert(entry, "redo");
      if (entry.undo > 0) {
        this.#undoStack.push(entry);
      }
      return true;
    });
  }

  /**
   * Runs one history operation alone. Pending writes would be committed into its Loro items, and a
   * call from inside another operation, such as a document subscriber notified by one of its commits,
   * would push items between that operation's items or past its stack updates; both are refused before
   * any stack changes. A subscriber's throw does not escape Loro's commit, so the outer operation
   * completes.
   */
  #exclusive<T>(operation: () => T): T {
    if (this.#busy || this.#graph.store.doc.getPendingTxnLength() > 0) {
      throw new Error("a history operation runs alone, with no other writes pending");
    }
    this.#busy = true;
    try {
      return operation();
    } finally {
      this.#busy = false;
    }
  }

  /** Runs `write` and returns how many undo items it pushed onto either stack. */
  #countPushes(write: () => void): number {
    this.#counting = true;
    this.#pushes = 0;
    try {
      write();
      return this.#pushes;
    } finally {
      this.#counting = false;
    }
  }

  /**
   * Calls Loro's inverse as often as the entry counts in `direction`, whatever each call returns, and
   * counts the pushes it causes as the opposite count. After an Undo, Trash lists what the step created.
   */
  #invert(entry: Entry, direction: Direction): void {
    const pushed = this.#countPushes(() => {
      for (let item = 0; item < entry[direction]; item++) {
        if (direction === "undo") {
          this.#manager.undo();
        } else {
          this.#manager.redo();
        }
      }
    });
    if (direction === "undo") {
      entry.redo = pushed;
      this.#listCreatedInTrash(entry.created);
    } else {
      entry.undo = pushed;
    }
  }

  /**
   * Inserts a Trash entry at the top for each created node Trash does not list, in creation order, in
   * a commit the undo manager skips, so Redo keeps it. Whether another replica's support keeps the
   * node present does not matter: another replica's Undo may still remove that support.
   */
  #listCreatedInTrash(created: readonly NodeId[]): void {
    const { store, system } = this.#graph;
    const missing = created.filter((id) => !lists(this.#graph, system.trash, id));
    for (const [index, id] of missing.entries()) {
      insertListing(store, system.trash, id, index);
    }
    store.doc.commit({ origin: HISTORY });
  }

  /**
   * Drops whole commands from the bottom until the items the history owns fit; their items become
   * stale at the bottom of Loro's stack. A command larger than the capacity goes with everything below.
   */
  #evict(): void {
    let owned = this.#ownedItems();
    while (owned > this.#capacity) {
      const dropped = this.#undoStack.shift()!;
      if (dropped === this.#groupEntry) {
        this.#groupEntry = undefined;
      }
      owned -= dropped.undo;
      this.#stale += dropped.undo;
    }
  }

  /**
   * With stale items, the next command's first push trims exactly them: Loro trims at a push, even
   * mid-command, so its limit stays unbounded except for that one push. Undo, Redo and imports never
   * trim.
   */
  #lowerLimitForStale(): void {
    if (this.#stale > 0) {
      this.#manager.setMaxUndoSteps(this.#ownedItems() + 1);
      this.#lowered = true;
    }
  }

  #raiseLimit(): void {
    this.#manager.setMaxUndoSteps(UNBOUNDED_UNDO_STEPS);
    this.#lowered = false;
  }

  #ownedItems(): number {
    return this.#undoStack.reduce((sum, entry) => sum + entry.undo, 0);
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    ((typeof value === "object" && value !== null) || typeof value === "function") &&
    "then" in value &&
    typeof value.then === "function"
  );
}
