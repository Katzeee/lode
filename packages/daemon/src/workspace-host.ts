// Purpose: Routes mounted workspace identities to isolated single-replica writers and remembers local directory bindings.

import { realpathSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { DocId } from "@lode/core";
import { readStoredWorkspaceOnce, type StoredWorkspacePayload } from "@lode/store/snapshot";
import { lockWorkspace, type LockHandle } from "./lock.ts";
import { catalogDatabasePath } from "./profile.ts";
import type { DaemonEvent, MountedWorkspace, Mount } from "@lode/protocol";
import { Authority } from "./replica.ts";
import { SearchService, type SearchWorkerFile } from "./search-service.ts";

export type HostedWorkspace = {
  workspace: MountedWorkspace;
  authority: Authority;
  search: SearchService;
  lock: LockHandle;
};

export class WorkspaceHost {
  readonly generation: number;
  readonly #catalog: DatabaseSync;
  readonly #hosted = new Map<DocId, HostedWorkspace>();
  readonly #searchWorker: SearchWorkerFile;
  readonly #onEvent: ((event: DaemonEvent) => void) | undefined;

  constructor(profile: string, searchWorker: SearchWorkerFile, onEvent?: (event: DaemonEvent) => void) {
    this.#searchWorker = searchWorker;
    this.#onEvent = onEvent;
    const catalog = new DatabaseSync(catalogDatabasePath(profile));
    try {
      catalog.exec(
        "CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, directory TEXT UNIQUE NOT NULL) STRICT;" +
          "CREATE TABLE IF NOT EXISTS daemon_meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT;",
      );
      const row = catalog.prepare("SELECT value FROM daemon_meta WHERE key = 'generation'").get() as
        { value: number } | undefined;
      const nextGeneration = (row?.value ?? 0) + 1;
      catalog.prepare("INSERT OR REPLACE INTO daemon_meta (key, value) VALUES ('generation', ?)").run(nextGeneration);
      this.generation = nextGeneration;
    } catch (error) {
      catalog.close();
      throw error;
    }
    this.#catalog = catalog;
  }

  list(): MountedWorkspace[] {
    return this.#catalog.prepare("SELECT id, directory FROM workspaces ORDER BY rowid").all().map(descriptor);
  }

  mount(request: Mount): MountedWorkspace {
    const directory = realpathSync(request.directory);
    const active = [...this.#hosted.values()].find((entry) => entry.workspace.directory === directory);
    return active?.workspace ?? this.#open(directory, request.create).workspace;
  }

  attach(id: DocId): HostedWorkspace {
    const active = this.#hosted.get(id);
    if (active !== undefined) {
      return active;
    }
    const row = this.#catalog.prepare("SELECT id, directory FROM workspaces WHERE id = ?").get(id);
    if (row === undefined) {
      throw new Error("Workspace is not mounted in this profile");
    }
    return this.#open(descriptor(row).directory, undefined, id);
  }

  async close(compact: boolean): Promise<void> {
    const failures: unknown[] = [];
    for (const { authority, search, lock } of this.#hosted.values()) {
      try {
        await authority.drain();
      } catch (error) {
        failures.push(error);
      }
      try {
        await search.close();
      } catch (error) {
        failures.push(error);
      }
      try {
        if (compact) {
          authority.compact();
        }
      } catch (error) {
        failures.push(error);
      }
      try {
        authority.close();
      } catch (error) {
        failures.push(error);
      }
      try {
        lock.release();
      } catch (error) {
        failures.push(error);
      }
    }
    this.#catalog.close();
    if (failures.length > 0) {
      throw new AggregateError(failures, "Closing mounted workspaces failed");
    }
  }

  #open(directory: string, create?: Mount["create"], expected?: DocId): HostedWorkspace {
    const lock = lockWorkspace(directory);
    let authority: Authority | undefined;
    let search: SearchService | undefined;
    try {
      let preloaded: StoredWorkspacePayload | undefined;
      if (create === undefined || expected !== undefined) {
        // Single read-only load validates format and feeds Authority without double-loading the snapshot.
        preloaded = readStoredWorkspaceOnce(directory);
        const { id } = preloaded.stored.version;
        if (expected !== undefined && expected !== id) {
          throw new Error("The mounted directory now contains a different workspace");
        }
        if (this.#hosted.has(id)) {
          throw new Error("This workspace is already mounted from a different directory");
        }
      }
      let workspaceId: DocId | undefined = preloaded?.stored.version.id;
      authority = new Authority(
        directory,
        create,
        ({ version, rev, undoState, sourceSessionId, sourceSeq }) => {
          search?.refresh();
          if (workspaceId !== undefined) {
            this.#onEvent?.({
              kind: "workspaceChanged",
              workspace: workspaceId,
              version,
              rev,
              undoState,
              ...(sourceSessionId !== undefined ? { sourceSessionId } : {}),
              ...(sourceSeq !== undefined ? { sourceSeq } : {}),
            });
          }
        },
        preloaded,
        () => lock.assertActive(),
      );
      const { id } = authority.store;
      workspaceId = id;
      if (this.#hosted.has(id)) {
        throw new Error("This workspace is already mounted from a different directory");
      }
      const workspace: MountedWorkspace = { id, directory };
      this.#catalog.prepare("INSERT OR REPLACE INTO workspaces (id, directory) VALUES (?, ?)").run(id, directory);
      // Search worker starts lazily on first search query so opening large workspaces never blocks.
      search = new SearchService(this.#searchWorker, directory, id, authority);
      const hosted: HostedWorkspace = { workspace, authority, search, lock };
      this.#hosted.set(id, hosted);
      this.#onEvent?.({ kind: "workspaceMounted", workspace });
      return hosted;
    } catch (error) {
      try {
        authority?.close();
      } finally {
        lock.release();
      }
      throw error;
    }
  }
}

function descriptor(row: Record<string, unknown>): MountedWorkspace {
  return { id: String(row.id) as DocId, directory: String(row.directory) };
}
