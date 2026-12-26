// Purpose: Provides a thin, replica-free SDK over the local daemon's multiplexed App API, catalog, and event stream.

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
import type { DaemonConnection } from "@lode/daemon/client";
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
import { connectDaemon, ensureDaemon, probeDaemon, stopDaemon } from "@lode/daemon/runtime";
import {
  buildAppRequest,
  initProfileWorkspace,
  isDisconnectError,
  resolveProfileWorkspace,
  toEnsureOptions,
  type AppCallOptions,
  type AppCallResult,
  type DryRunCallResult,
  type LodeClientOptions,
  type SubscribeOptions,
} from "./workspace-catalog.ts";

export type { AppCallOptions, AppCallResult, DryRunCallResult, LodeClientOptions, SubscribeOptions };

export class LodeClient {
  readonly profile: string;
  readonly sessionId: string;
  readonly #options: LodeClientOptions;
  readonly #defaultOrigin: CommandOrigin;
  readonly #eventListeners = new Set<(event: DaemonEvent) => void>();
  readonly #subscriptions = new Map<DocId | "*", { excludeSelf: boolean }>();
  #connection: DaemonConnection | undefined;
  #info: DaemonInfo;
  #closed = false;

  private constructor(profile: string, connection: DaemonConnection, info: DaemonInfo, options: LodeClientOptions) {
    this.profile = profile;
    this.sessionId = options.sessionId ?? randomUUID();
    this.#connection = connection;
    this.#info = info;
    this.#options = options;
    this.#defaultOrigin = options.defaultOrigin ?? "automation";
    this.#bindConnection(connection);
  }

  static async connect(options: LodeClientOptions = {}): Promise<LodeClient> {
    const connected = await connectDaemon(toEnsureOptions(options.profile, options));
    return new LodeClient(connected.profile, connected.connection, connected.info, options);
  }

  static async status(profile?: string): Promise<Readonly<{ profile: string; running: boolean; info?: DaemonInfo }>> {
    const resolved = resolveProfile(profile);
    const info = await probeDaemon(resolved);
    return info === undefined ? { profile: resolved, running: false } : { profile: resolved, running: true, info };
  }

  static async startDaemon(options: LodeClientOptions = {}): Promise<Readonly<{ profile: string; info: DaemonInfo }>> {
    return ensureDaemon(toEnsureOptions(options.profile, options));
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
    const requestId = options.requestId ?? (APP_MUTATION_METHODS.has(method) ? randomUUID() : undefined);
    return this.#sendApp(workspace, method, params, { ...options, requestId, dryRun: false }) as Promise<
      AppCallResult<M>
    >;
  }

  async dryRun<M extends AppMethod>(
    workspace: DocId,
    method: M,
    params: AppMethodMap[M]["params"],
    options: AppCallOptions = {},
  ): Promise<DryRunCallResult> {
    return this.#sendApp(workspace, method, params, {
      ...options,
      requestId: undefined,
      dryRun: true,
    }) as Promise<DryRunCallResult>;
  }

  async #sendApp<M extends AppMethod>(
    workspace: DocId,
    method: M,
    params: AppMethodMap[M]["params"],
    options: AppCallOptions & Readonly<{ dryRun: boolean }>,
  ): Promise<Readonly<{ data: unknown; version: unknown }>> {
    const executeOnce = async () => {
      const connection = await this.#ensureConnected();
      const message = buildAppRequest(
        this.sessionId,
        workspace,
        options.origin ?? this.#defaultOrigin,
        method,
        params,
        {
          requestId: options.requestId,
          dryRun: options.dryRun,
        },
      );
      const response = await connection.request(message, { timeoutMs: options.timeoutMs ?? 30_000 });
      if (response.type !== "appResult") {
        throw new LodeAppError("INTERNAL", `Unexpected response type: ${response.type}`);
      }
      if (!response.ok) {
        throw LodeAppError.fromPayload(response.error);
      }
      return { data: response.data, version: response.version };
    };
    return this.#withDisconnectRetry(executeOnce, options.retryOnDisconnect);
  }

  async callStream<M extends AppMethod>(
    workspace: DocId,
    method: M,
    params: AppMethodMap[M]["params"],
    onChunk: (chunk: AppChunkResponse) => void,
    options: AppCallOptions & Readonly<{ chunkSize?: number }> = {},
  ): Promise<AppChunkResponse> {
    const connection = await this.#ensureConnected();
    const message = buildAppRequest(this.sessionId, workspace, options.origin ?? this.#defaultOrigin, method, params, {
      requestId: options.requestId,
      stream: true,
      chunkSize: options.chunkSize,
    });
    const response = await connection.requestStream(message, onChunk, { timeoutMs: options.timeoutMs ?? 30_000 });
    if (response.type === "appResult" && !response.ok) {
      throw LodeAppError.fromPayload(response.error);
    }
    if (response.type !== "appChunk") {
      throw new LodeAppError("INTERNAL", `Unexpected stream response type: ${response.type}`);
    }
    return response;
  }

  async subscribe(workspace?: DocId, options: SubscribeOptions = {}): Promise<void> {
    const key = workspace ?? "*";
    const excludeSelf = options.excludeSelf ?? false;
    this.#subscriptions.set(key, { excludeSelf });
    const connection = await this.#ensureConnected();
    const response = await connection.request({
      type: "subscribe",
      workspace,
      sessionId: this.sessionId,
      excludeSelf,
    });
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

  async #withDisconnectRetry<T>(executeOnce: () => Promise<T>, retryOnDisconnect?: boolean): Promise<T> {
    try {
      return await executeOnce();
    } catch (error) {
      const canRetry = retryOnDisconnect !== false && !this.#closed && isDisconnectError(error);
      if (!canRetry) {
        throw error;
      }
      this.#dropConnection();
      return executeOnce();
    }
  }

  async #ensureConnected(): Promise<DaemonConnection> {
    if (this.#closed) {
      throw new LodeAppError("CONFLICT", "LodeClient is closed");
    }
    if (this.#connection !== undefined && !this.#connection.destroyed) {
      return this.#connection;
    }
    const connected = await connectDaemon(toEnsureOptions(this.profile, this.#options));
    this.#info = connected.info;
    this.#connection = connected.connection;
    this.#bindConnection(connected.connection);
    for (const [sub, subOpts] of this.#subscriptions) {
      await connected.connection.request({
        type: "subscribe",
        workspace: sub === "*" ? undefined : sub,
        sessionId: this.sessionId,
        excludeSelf: subOpts.excludeSelf,
      });
    }
    return connected.connection;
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
