// Purpose: Serializes FIFO interactive commands and history operations with per-node sync ticks, durable undo idempotency, and disconnect replay.

import { addressKey, type DocId, type WorkspaceVersion } from "@lode/core/client";
import type {
  EditorCommand,
  EditorCommandResultMap,
  EditorResultResponse,
  UndoStateSummary,
} from "@lode/daemon/editor-contract";
import type { EditorTransport } from "../bridge.ts";

type QueuedCommand = {
  kind: "command";
  requestId: string;
  command: EditorCommand;
  seq: number;
  nodeKey?: string;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
};

type QueuedHistory = {
  kind: "history";
  requestId?: string;
  action: "undo" | "redo" | "beginUndoGroup" | "endUndoGroup";
  groupId?: string;
  resolve: (value: boolean) => void;
  reject: (error: unknown) => void;
};

type QueuedOp = QueuedCommand | QueuedHistory;

type CommandQueueHost = Readonly<{
  id: DocId;
  sessionId: string;
  transport: EditorTransport;
  isActive: () => boolean;
  isConnected: () => boolean;
  onPendingStart: () => void;
  onSettled: (version: WorkspaceVersion | undefined, undoState: UndoStateSummary | undefined, rev?: number) => void;
  onDisconnected: (message: string) => void;
  onStepComplete: () => void;
  onRevisionBump: () => void;
}>;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class EditorCommandQueue {
  readonly #host: CommandQueueHost;
  readonly #inFlightSeqByNode = new Map<string, number>();
  readonly #ackedSeqByNode = new Map<string, number>();
  readonly #nodeSyncTick = new Map<string, number>();
  readonly #nodeSyncListeners = new Map<string, Set<() => void>>();
  readonly #opQueue: QueuedOp[] = [];
  #nextSeq = 1;
  #inFlightCount = 0;
  #draining = false;

  constructor(host: CommandQueueHost) {
    this.#host = host;
  }

  /** True when an interactive command is queued with no later undo/redo queued behind it. */
  hasTrailingPendingCommand(): boolean {
    for (let i = this.#opQueue.length - 1; i >= 0; i--) {
      const item = this.#opQueue[i]!;
      if (item.kind === "command") {
        return true;
      }
      if (item.action === "undo" || item.action === "redo") {
        return false;
      }
    }
    return false;
  }

  hasPendingCommand(): boolean {
    return this.#opQueue.some((item) => item.kind === "command");
  }

  hasPendingWrites(): boolean {
    return this.#inFlightCount > 0 || this.#opQueue.length > 0;
  }

  hasPendingEditForNode(nodeKey: string): boolean {
    return (this.#inFlightSeqByNode.get(nodeKey) ?? 0) > (this.#ackedSeqByNode.get(nodeKey) ?? 0);
  }

  getNodeSyncTick(nodeKey: string): number {
    return this.#nodeSyncTick.get(nodeKey) ?? 0;
  }

  subscribeNodeSync(nodeKey: string, listener: () => void): () => void {
    const set = this.#nodeSyncListeners.get(nodeKey) ?? new Set<() => void>();
    this.#nodeSyncListeners.set(nodeKey, set);
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) {
        this.#nodeSyncListeners.delete(nodeKey);
      }
    };
  }

  /** Prepends reconnect undo-group re-registration ahead of replayed commands without duplicating existing head entries. */
  prependUndoGroupRestore(groupIds: Iterable<string>): void {
    const headGroups = new Set<string>();
    for (const item of this.#opQueue) {
      if (item.kind === "history" && item.action === "beginUndoGroup" && item.groupId !== undefined) {
        headGroups.add(item.groupId);
      } else {
        break;
      }
    }
    const toPrepend: QueuedHistory[] = [...groupIds]
      .filter((groupId) => !headGroups.has(groupId))
      .map((groupId) => ({ kind: "history", action: "beginUndoGroup", groupId, resolve: () => {}, reject: () => {} }));
    if (toPrepend.length > 0) {
      this.#opQueue.unshift(...toPrepend);
    }
  }

  enqueueCommand<C extends EditorCommand>(
    command: C,
    options?: Readonly<{ requestId?: string; nodeKey?: string }>,
  ): Promise<EditorCommandResultMap[C["kind"]]> {
    if (!this.#host.isActive()) {
      return Promise.resolve(undefined as EditorCommandResultMap[C["kind"]]);
    }
    const seq = this.#nextSeq++;
    const requestId = options?.requestId ?? crypto.randomUUID();
    const nodeKey = options?.nodeKey ?? defaultCommandNodeKey(command);
    if (nodeKey !== undefined) {
      this.#inFlightSeqByNode.set(nodeKey, seq);
    }
    this.#host.onPendingStart();
    return new Promise<EditorCommandResultMap[C["kind"]]>((resolve, reject) => {
      this.#opQueue.push({
        kind: "command",
        requestId,
        command,
        seq,
        nodeKey,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      void this.drain();
    });
  }

  enqueueHistory(action: "undo" | "redo" | "beginUndoGroup" | "endUndoGroup", groupId?: string): Promise<boolean> {
    if (!this.#host.isActive()) {
      return Promise.resolve(false);
    }
    const requestId = action === "undo" || action === "redo" ? crypto.randomUUID() : undefined;
    this.#host.onPendingStart();
    return new Promise<boolean>((resolve, reject) => {
      this.#opQueue.push({ kind: "history", requestId, action, groupId, resolve, reject });
      void this.drain();
    });
  }

  async flushForClose(deadlineMs: number, ensureConnected: () => Promise<boolean>): Promise<boolean> {
    if (!this.#host.isActive()) {
      return true;
    }
    for (;;) {
      if (!this.hasPendingWrites()) {
        return true;
      }
      if (Date.now() >= deadlineMs) {
        return !this.hasPendingWrites();
      }
      if (!this.#host.isConnected()) {
        const ok = await ensureConnected();
        if (!ok && Date.now() >= deadlineMs) {
          return false;
        }
      }
      void this.drain();
      await wait(Math.min(30, Math.max(1, deadlineMs - Date.now())));
    }
  }

  async drain(): Promise<void> {
    if (this.#draining || !this.#host.isActive() || !this.#host.isConnected()) {
      return;
    }
    this.#draining = true;
    try {
      while (this.#host.isActive() && this.#host.isConnected() && this.#opQueue.length > 0) {
        const item = this.#opQueue[0]!;
        const keepGoing = item.kind === "history" ? await this.#runHistory(item) : await this.#runCommand(item);
        if (!keepGoing) {
          break;
        }
      }
    } finally {
      this.#draining = false;
    }
  }

  async #runHistory(item: QueuedHistory): Promise<boolean> {
    this.#inFlightCount += 1;
    this.#host.onStepComplete();
    try {
      const response = await this.#host.transport.invoke({
        op: "history",
        ...(item.requestId !== undefined ? { requestId: item.requestId } : {}),
        sessionId: this.#host.sessionId,
        workspace: this.#host.id,
        action: item.action,
        ...(item.groupId !== undefined ? { groupId: item.groupId } : {}),
      });
      this.#opQueue.shift();
      if (response.ok) {
        this.#host.onSettled(response.version, response.undoState, response.rev);
        item.resolve(Boolean(response.data));
        this.#host.onRevisionBump();
      } else {
        item.reject(new Error(response.error.message));
      }
      return true;
    } catch (error) {
      if (!this.#host.isConnected() || isDisconnectError(error)) {
        this.#host.onDisconnected(error instanceof Error ? error.message : String(error));
        return false;
      }
      this.#opQueue.shift();
      item.reject(error);
      return true;
    } finally {
      this.#inFlightCount = Math.max(0, this.#inFlightCount - 1);
      this.#host.onStepComplete();
    }
  }

  async #runCommand(item: QueuedCommand): Promise<boolean> {
    this.#inFlightCount += 1;
    this.#host.onStepComplete();
    try {
      const response: EditorResultResponse = await this.#host.transport.invoke({
        op: "command",
        requestId: item.requestId,
        sessionId: this.#host.sessionId,
        workspace: this.#host.id,
        command: item.command,
        seq: item.seq,
      });
      this.#opQueue.shift();
      this.#ackNodeSeq(item.nodeKey, item.seq);
      if (response.ok) {
        this.#host.onSettled(response.version, response.undoState, response.rev);
        item.resolve(response.data);
        this.#host.onRevisionBump();
      } else {
        // Command rejected by kernel -> bump node sync tick & revision so optimistic UI reconciles cleanly.
        this.#bumpNodeSync(item.nodeKey);
        this.#host.onRevisionBump();
        item.reject(new Error(response.error.message));
      }
      return true;
    } catch (error) {
      if (!this.#host.isConnected() || isDisconnectError(error)) {
        // Preserve item at head with its idempotent requestId for replay once daemon reconnects.
        this.#host.onDisconnected(error instanceof Error ? error.message : String(error));
        return false;
      }
      this.#opQueue.shift();
      this.#ackNodeSeq(item.nodeKey, item.seq);
      this.#bumpNodeSync(item.nodeKey);
      this.#host.onRevisionBump();
      item.reject(error);
      return true;
    } finally {
      this.#inFlightCount = Math.max(0, this.#inFlightCount - 1);
      this.#host.onStepComplete();
    }
  }

  #ackNodeSeq(nodeKey: string | undefined, seq: number): void {
    if (nodeKey !== undefined) {
      this.#ackedSeqByNode.set(nodeKey, Math.max(this.#ackedSeqByNode.get(nodeKey) ?? 0, seq));
      if (!this.hasPendingEditForNode(nodeKey)) {
        this.#bumpNodeSync(nodeKey);
      }
    }
  }

  #bumpNodeSync(nodeKey: string | undefined): void {
    if (nodeKey === undefined) {
      return;
    }
    this.#nodeSyncTick.set(nodeKey, (this.#nodeSyncTick.get(nodeKey) ?? 0) + 1);
    const listeners = this.#nodeSyncListeners.get(nodeKey);
    if (listeners !== undefined) {
      for (const listener of listeners) {
        listener();
      }
    }
  }
}

function defaultCommandNodeKey(command: EditorCommand): string | undefined {
  if (command.kind === "editText" || command.kind === "setDateValue") {
    return addressKey(command.address);
  }
  if (command.kind === "editLineText") {
    return addressKey(command.line.node);
  }
  if (command.kind === "vimChangeRows") {
    return addressKey(command.primary.node);
  }
  if (command.kind === "deleteText" || command.kind === "unlink") {
    return addressKey(command.range.host);
  }
  return command.kind === "anchorEdit" ? addressKey(command.host) : undefined;
}

const DISCONNECT_PATTERN = /disconnected|unavailable|shutting down|EPIPE|ECONNRESET|ENOENT/;
function isDisconnectError(error: unknown): boolean {
  return DISCONNECT_PATTERN.test(error instanceof Error ? error.message : String(error));
}
