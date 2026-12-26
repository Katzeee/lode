// Purpose: Provides a thin, replica-free SDK over the local daemon's App API, workspace catalog, and event stream.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import {
  APP_MUTATION_METHODS,
  LodeAppError,
  type AppMethod,
  type AppMethodMap,
  type CommandOrigin,
  type DocId,
} from "@lode/app/contract";
import { DaemonConnection } from "@lode/daemon/client";
import { resolveProfile, writeLastWorkspace } from "@lode/daemon/profile";
import {
  DAEMON_BUILD,
  protocolVersion,
  type AppChunkResponse,
  type DaemonCapability,
  type DaemonEvent,
  type DaemonInfo,
  type MountedWorkspace,
} from "@lode/daemon/protocol";
import {
  DEFAULT_CLI_IDLE_MS,
  connectExistingDaemon,
  ensureDaemon,
  probeDaemon,
  stopDaemon,
  type EnsureDaemonOptions,
} from "@lode/daemon/runtime";
import {
  initProfileWorkspace,
  isDisconnectError,
  resolveProfileWorkspace,
  toEnsureOptions,
} from "./workspace-catalog.ts";

export type LodeClientOptions = Readonly<{
  profile?: string;
  idleMs?: number;
  startTimeoutMs?: number;
  restartOnMismatch?: boolean;
  defaultOrigin?: CommandOrigin;
  spawn?: EnsureDaemonOptions["spawn"];
}>;

export type AppCallOptions = Readonly<{
  origin?: CommandOrigin;
  requestId?: string;
  timeoutMs?: number;
  retryOnDisconnect?: boolean;
}>;

export type AppCallResult<M extends AppMethod> = Readonly<{
  data: AppMethodMap[M]["result"];
  version: unknown;
}>;

export class LodeClient {
  readonly profile: string;
  readonly #options: LodeClientOptions;
  readonly #defaultOrigin: CommandOrigin;
  readonly #eventListeners = new Set<(event: DaemonEvent) => void>();
  readonly #subscriptions = new Set<DocId | "*">();
  #connection: DaemonConnection | undefined;
  #info: DaemonInfo;
  #closed = false;

  private constructor(profile: string, connection: DaemonConnection, info: DaemonInfo, options: LodeClientOptions) {
    this.profile = profile;
    this.#connection = connection;
    this.#info = info;
    this.#options = options;
    this.#defaultOrigin = options.defaultOrigin ?? "automation";
    this.#bindConnection(connection);
  }

  static async connect(options: LodeClientOptions = {}): Promise<LodeClient> {
    const profile = resolveProfile(options.profile);
    const warm = await connectExistingDaemon(profile);
    if (warm !== undefined && warm.info.protocol === protocolVersion) {
      return new LodeClient(profile, warm.connection, warm.info, options);
    }
    warm?.connection.close();
    const ensured = await ensureDaemon({ idleMs: DEFAULT_CLI_IDLE_MS, ...toEnsureOptions(profile, options) });
    const connection = await DaemonConnection.connect(ensured.profile, { timeoutMs: 2000 });
    return new LodeClient(ensured.profile, connection, ensured.info, options);
  }

  static async status(profile?: string): Promise<Readonly<{ profile: string; running: boolean; info?: DaemonInfo }>> {
    const resolved = resolveProfile(profile);
    const info = await probeDaemon(resolved);
    return info === undefined ? { profile: resolved, running: false } : { profile: resolved, running: true, info };
  }

  static async startDaemon(options: LodeClientOptions = {}): Promise<Readonly<{ profile: string; info: DaemonInfo }>> {
    return ensureDaemon({ idleMs: DEFAULT_CLI_IDLE_MS, ...toEnsureOptions(options.profile, options) });
  }

  static async stopDaemon(profile?: string): Promise<Readonly<{ profile: string; stopped: boolean }>> {
    const resolved = resolveProfile(profile);
    const stopped = await stopDaemon(resolved);
    return { profile: resolved, stopped };
  }

  get info(): DaemonInfo {
    return this.#info;
  }

  hasCapability(capability: DaemonCapability): boolean {
    return this.#info.capabilities.includes(capability);
  }

  async handshake(): Promise<DaemonInfo> {
    const connection = await this.#ensureConnected();
    const response = await connection.request({
      type: "handshake",
      protocol: protocolVersion,
      clientBuild: DAEMON_BUILD,
    });
    if (response.type !== "daemonInfo") {
      throw new LodeAppError("INTERNAL", "Unexpected response to daemon handshake");
    }
    this.#info = response.info;
    return response.info;
  }

  async listWorkspaces(): Promise<MountedWorkspace[]> {
    const connection = await this.#ensureConnected();
    const response = await connection.request({ type: "list" });
    if (response.type !== "workspaces") {
      throw new LodeAppError("INTERNAL", "Daemon did not return workspace list");
    }
    return response.workspaces;
  }

  async mountWorkspace(
    directory: string,
    create?: { name: string },
    options: Readonly<{ timeoutMs?: number }> = {},
  ): Promise<MountedWorkspace> {
    if (create !== undefined && !existsSync(directory)) {
      mkdirSync(directory, { recursive: true });
    }
    const canonical = realpathSync(directory);
    const connection = await this.#ensureConnected();
    const response = await connection.request(
      { type: "mount", directory: canonical, ...(create !== undefined ? { create } : {}) },
      { timeoutMs: options.timeoutMs ?? 120_000 },
    );
    if (response.type !== "mounted") {
      throw new LodeAppError("INTERNAL", "Daemon did not mount workspace");
    }
    return response.workspace;
  }

  async initWorkspace(directory?: string, name?: string): Promise<MountedWorkspace> {
    return initProfileWorkspace(this, directory, name);
  }

  async useWorkspace(selector: string): Promise<MountedWorkspace> {
    const workspace = await this.resolveWorkspace(selector);
    writeLastWorkspace(this.profile, workspace.directory);
    return workspace;
  }

  async resolveWorkspace(explicit?: string): Promise<MountedWorkspace> {
    return resolveProfileWorkspace(
      {
        profile: this.profile,
        cachedWorkspaces: this.#info.workspaces,
        listWorkspaces: () => this.listWorkspaces(),
        mountWorkspace: (dir, create) => this.mountWorkspace(dir, create),
      },
      explicit,
    );
  }

  async call<M extends AppMethod>(
    workspace: DocId,
    method: M,
    params: AppMethodMap[M]["params"],
    options: AppCallOptions = {},
  ): Promise<AppCallResult<M>> {
    const mutating = APP_MUTATION_METHODS.has(method);
    const requestId = options.requestId ?? (mutating ? randomUUID() : undefined);
    const origin = options.origin ?? this.#defaultOrigin;
    const executeOnce = async (): Promise<AppCallResult<M>> => {
      const connection = await this.#ensureConnected();
      const response = await connection.request(
        {
          type: "app",
          id: randomUUID(),
          ...(requestId !== undefined ? { requestId } : {}),
          workspace,
          origin,
          method,
          params,
        },
        { timeoutMs: options.timeoutMs ?? 30_000 },
      );
      if (response.type !== "appResult") {
        throw new LodeAppError("INTERNAL", `Unexpected response type: ${response.type}`);
      }
      if (!response.ok) {
        throw new LodeAppError(response.error.code, response.error.message, response.error.details);
      }
      return { data: response.data as AppMethodMap[M]["result"], version: response.version };
    };
    try {
      return await executeOnce();
    } catch (error) {
      const canRetry = options.retryOnDisconnect !== false && !this.#closed && isDisconnectError(error);
      if (!canRetry) {
        throw error;
      }
      this.#dropConnection();
      return executeOnce();
    }
  }

  async callStream<M extends AppMethod>(
    workspace: DocId,
    method: M,
    params: AppMethodMap[M]["params"],
    onChunk: (chunk: AppChunkResponse) => void,
    options: AppCallOptions & Readonly<{ chunkSize?: number }> = {},
  ): Promise<AppChunkResponse> {
    const connection = await this.#ensureConnected();
    const response = await connection.requestStream(
      {
        type: "app",
        id: randomUUID(),
        ...(options.requestId !== undefined ? { requestId: options.requestId } : {}),
        workspace,
        origin: options.origin ?? this.#defaultOrigin,
        method,
        params,
        stream: true,
        chunkSize: options.chunkSize,
      },
      onChunk,
      { timeoutMs: options.timeoutMs ?? 30_000 },
    );
    if (response.type === "appResult" && !response.ok) {
      throw new LodeAppError(response.error.code, response.error.message, response.error.details);
    }
    if (response.type !== "appChunk") {
      throw new LodeAppError("INTERNAL", `Unexpected stream response type: ${response.type}`);
    }
    return response;
  }

  async subscribe(workspace?: DocId): Promise<void> {
    const key = workspace ?? "*";
    this.#subscriptions.add(key);
    const connection = await this.#ensureConnected();
    const response = await connection.request({ type: "subscribe", workspace });
    if (response.type !== "subscribed") {
      throw new LodeAppError("INTERNAL", "Failed to subscribe to daemon events");
    }
  }

  async unsubscribe(workspace?: DocId): Promise<void> {
    if (workspace === undefined) {
      this.#subscriptions.clear();
    } else {
      this.#subscriptions.delete(workspace);
    }
    if (this.#connection === undefined || this.#connection.destroyed) {
      return;
    }
    await this.#connection.request({ type: "unsubscribe", workspace });
  }

  onEvent(listener: (event: DaemonEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  close(): void {
    this.#closed = true;
    this.#dropConnection();
  }

  async #ensureConnected(): Promise<DaemonConnection> {
    if (this.#closed) {
      throw new LodeAppError("CONFLICT", "LodeClient is closed");
    }
    if (this.#connection !== undefined && !this.#connection.destroyed) {
      return this.#connection;
    }
    const ensured = await ensureDaemon({
      idleMs: DEFAULT_CLI_IDLE_MS,
      ...toEnsureOptions(this.profile, this.#options),
    });
    this.#info = ensured.info;
    const connection = await DaemonConnection.connect(this.profile, { timeoutMs: 2000 });
    this.#connection = connection;
    this.#bindConnection(connection);
    for (const sub of this.#subscriptions) {
      await connection.request({ type: "subscribe", workspace: sub === "*" ? undefined : sub });
    }
    return connection;
  }

  #bindConnection(connection: DaemonConnection): void {
    connection.onEvent((event) => {
      for (const listener of this.#eventListeners) {
        listener(event);
      }
    });
    connection.onDisconnect(() => {
      if (this.#connection === connection) {
        this.#connection = undefined;
      }
    });
  }

  #dropConnection(): void {
    const active = this.#connection;
    this.#connection = undefined;
    active?.close();
  }
}
