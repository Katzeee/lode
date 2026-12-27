// Purpose: Serializes FIFO interactive commands and history operations with optimistic node sequence tracking and disconnect replay.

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
  onSettled: (version: WorkspaceVersion, undoState: UndoStateSummary) => void;
  onDisconnected: (message: string) => void;
  onStepComplete: () => void;
  onRevisionBump: () => void;
}>;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class EditorCommandQueue {
  readonly #host: CommandQueueHost;
  readonly #inFlightSeqByNode = new Map<string, number>();
  readonly #ackedSeqByNode = new Map<string, number>();
  readonly #opQueue: QueuedOp[] = [];
  #nextSeq = 1;
  #inFlightCount = 0;
  #draining = false;

  constructor(host: CommandQueueHost) {
    this.#host = host;
  }

  hasPendingCommand(): boolean {
    return this.#opQueue.some((item) => item.kind === "command");
  }

  hasPendingWrites(): boolean {
    return this.#inFlightCount > 0 || this.#opQueue.length > 0;
  }

  hasPendingEditForNode(nodeKey: string): boolean {
    const sent = this.#inFlightSeqByNode.get(nodeKey) ?? 0;
    const acked = this.#ackedSeqByNode.get(nodeKey) ?? 0;
    return sent > acked;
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
    this.#host.onPendingStart();
    return new Promise<boolean>((resolve, reject) => {
      this.#opQueue.push({ kind: "history", action, groupId, resolve, reject });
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
      const response = await this.#host.transport.history({
        sessionId: this.#host.sessionId,
        workspace: this.#host.id,
        action: item.action,
        groupId: item.groupId,
      });
      this.#opQueue.shift();
      if (response.ok) {
        this.#host.onSettled(response.version, response.undoState);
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
      const response: EditorResultResponse = await this.#host.transport.command({
        requestId: item.requestId,
        sessionId: this.#host.sessionId,
        workspace: this.#host.id,
        command: item.command,
        seq: item.seq,
      });
      this.#opQueue.shift();
      this.#ackNodeSeq(item.nodeKey, item.seq);
      if (response.ok) {
        this.#host.onSettled(response.version, response.undoState);
        item.resolve(response.data);
        this.#host.onRevisionBump();
      } else {
        // Command rejected by kernel -> trigger revision so optimistic UI reconciles cleanly.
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
  if (command.kind === "deleteText" || command.kind === "unlink") {
    return addressKey(command.range.host);
  }
  return command.kind === "anchorEdit" ? addressKey(command.host) : undefined;
}

function isDisconnectError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("disconnected") ||
    message.includes("unavailable") ||
    message.includes("shutting down") ||
    message.includes("EPIPE") ||
    message.includes("ECONNRESET") ||
    message.includes("ENOENT")
  );
}
