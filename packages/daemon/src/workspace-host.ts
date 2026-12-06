// Purpose: Routes mounted workspace identities to isolated writers and remembers local directory bindings.

import { realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DocId } from "@lode/core";
import { verifyStoredWorkspace } from "@lode/store/snapshot";
import { lock } from "./lock.ts";
import type { MountedWorkspace, Mount } from "./protocol.ts";
import { Authority } from "./replica.ts";
import { SearchService, type SearchWorkerFile } from "./search-service.ts";

type Hosted = { workspace: MountedWorkspace; authority: Authority; search: SearchService; unlock: () => void };

export class WorkspaceHost {
  readonly #catalog: DatabaseSync;
  readonly #hosted = new Map<DocId, Hosted>();
  readonly #searchWorker: SearchWorkerFile;

  constructor(profile: string, searchWorker: SearchWorkerFile) {
    this.#searchWorker = searchWorker;
    const catalog = new DatabaseSync(join(profile, "workspaces.sqlite"));
    try {
      catalog.exec(
        "CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, directory TEXT UNIQUE NOT NULL) STRICT",
      );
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

  attach(id: DocId): Hosted {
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
    for (const { authority, search, unlock } of this.#hosted.values()) {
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
        unlock();
      } catch (error) {
        failures.push(error);
      }
    }
    this.#catalog.close();
    if (failures.length > 0) {
      throw new AggregateError(failures, "Closing mounted workspaces failed");
    }
  }

  #open(directory: string, create?: Mount["create"], expected?: DocId): Hosted {
    const unlock = lock(directory, "writer.lock");
    let authority: Authority | undefined;
    let search: SearchService | undefined;
    try {
      if (create === undefined || expected !== undefined) {
        const id = verifyStoredWorkspace(directory).version.id;
        if (expected !== undefined && expected !== id) {
          throw new Error("The mounted directory now contains a different workspace");
        }
        if (this.#hosted.has(id)) {
          throw new Error("This workspace is already mounted from a different directory");
        }
      }
      authority = new Authority(directory, create, () => search?.refresh());
      const { id } = authority.store;
      if (this.#hosted.has(id)) {
        throw new Error("This workspace is already mounted from a different directory");
      }
      const workspace = { id, directory };
      this.#catalog.prepare("INSERT OR REPLACE INTO workspaces (id, directory) VALUES (?, ?)").run(id, directory);
      search = new SearchService(this.#searchWorker, directory, id);
      const hosted = { workspace, authority, search, unlock };
      this.#hosted.set(id, hosted);
      search.refresh();
      return hosted;
    } catch (error) {
      try {
        authority?.close();
      } finally {
        unlock();
      }
      throw error;
    }
  }
}

function descriptor(row: Record<string, unknown>): MountedWorkspace {
  return { id: String(row.id) as DocId, directory: String(row.directory) };
}
