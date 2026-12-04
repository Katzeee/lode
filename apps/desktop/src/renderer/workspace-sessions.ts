// Purpose: Owns the independent workspace sessions a desktop window mounts into one node space.

import { NodeSpace, type DocId } from "@lode/core";
import type { Desktop } from "../bridge.ts";
import { WorkspaceSession, type SaveStatus } from "./session.ts";

export class WorkspaceSessions {
  readonly space: NodeSpace;
  readonly #desktop: Desktop;
  readonly #changed: () => void;
  readonly #status = new Map<DocId, SaveStatus>();
  readonly #sessions = new Map<DocId, Promise<WorkspaceSession>>();
  readonly #subscriptions: (() => void)[] = [];
  #closing = false;

  private constructor(desktop: Desktop, root: WorkspaceSession, changed: () => void) {
    this.#desktop = desktop;
    this.#changed = changed;
    this.space = new NodeSpace(root.replica);
    this.#sessions.set(root.replica.id, Promise.resolve(root));
    this.#watch(root);
  }

  static async open(desktop: Desktop, id: DocId, changed: () => void): Promise<WorkspaceSessions> {
    let status: SaveStatus | undefined;
    let observe: (next: SaveStatus) => void = (next) => {
      status = next;
    };
    const root = await WorkspaceSession.open(await desktop.workspace(id), (next) => {
      observe(next);
    });
    const sessions = new WorkspaceSessions(desktop, root, changed);
    observe = (next) => sessions.#observe(id, next);
    if (status !== undefined) {
      sessions.#observe(id, status);
    }
    return sessions;
  }

  get status(): SaveStatus {
    const values = [...this.#status.values()];
    return { connected: values.every((status) => status.connected), saving: values.some((status) => status.saving) };
  }

  async mount(id: DocId): Promise<void> {
    if (this.#closing) {
      return;
    }
    let pending = this.#sessions.get(id);
    if (pending === undefined) {
      pending = this.#open(id);
      this.#sessions.set(id, pending);
    }
    await pending;
  }

  async close(): Promise<void> {
    this.#closing = true;
    for (const unsubscribe of this.#subscriptions) {
      unsubscribe();
    }
    await Promise.all(
      [...this.#sessions.values()].map(async (pending) => {
        const session = await pending.catch(() => undefined);
        await session?.close();
      }),
    );
  }

  async #open(id: DocId): Promise<WorkspaceSession> {
    try {
      const session = await WorkspaceSession.open(await this.#desktop.workspace(id), (next) => this.#observe(id, next));
      if (!this.#closing) {
        this.space.mount(session.replica);
        this.#watch(session);
        this.#changed();
      }
      return session;
    } catch (error) {
      this.#sessions.delete(id);
      this.#status.delete(id);
      throw error;
    }
  }

  #watch(session: WorkspaceSession): void {
    this.#subscriptions.push(session.replica.subscribeChanges(this.#changed));
  }

  #observe(id: DocId, next: SaveStatus): void {
    this.#status.set(id, next);
    if (!this.#closing) {
      this.#changed();
    }
  }
}
