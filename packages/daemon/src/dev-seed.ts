// Purpose: Creates reusable development workspaces through the normal daemon persistence path.

import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { Workspace, addressKey, coversVersion, type DocId } from "@lode/core";
import { latestSnapshot } from "@lode/store/snapshot";
import { DaemonConnection } from "./client.ts";
import { populateM2Seed } from "./dev-seed-m2.ts";
import { populateSharedTeamSeed } from "./dev-seed-shared.ts";
import { protocolVersion } from "./protocol.ts";
import { serve } from "./serve.ts";

export const developmentSeedRoot = resolve(import.meta.dirname, "../../../_local/dev-seed");
const outlinePresetFile = "seed-outline.json";

type SeedOutlinePreset = Readonly<{
  workspace: string;
  collapsedKeys: readonly string[];
  extraWorkspaces?: readonly string[];
}>;

export async function readSeedOutlinePreset(directory: string): Promise<SeedOutlinePreset | undefined> {
  try {
    return JSON.parse(await readFile(join(directory, outlinePresetFile), "utf8")) as SeedOutlinePreset;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

export async function seedWorkspace(root: string, { fresh = false }: { fresh?: boolean } = {}): Promise<string> {
  await mkdir(root, { recursive: true });
  root = await realpath(root);
  const current = join(root, "current");
  if (!fresh) {
    const existing = await readFile(current, "utf8").catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return undefined;
      }
      throw error;
    });
    if (existing !== undefined) {
      if (!/^workspace-[a-z\d]+$/i.test(existing)) {
        throw new Error("Invalid development seed workspace selection");
      }
      const directory = join(root, existing);
      latestSnapshot(directory);
      return directory;
    }
  }

  const directory = await mkdtemp(join(root, "workspace-"));
  const sharedDirectory = `${directory}-shared`;
  await mkdir(sharedDirectory, { recursive: true });
  try {
    await initialize(directory, sharedDirectory);
    const selection = join(directory, "current.tmp");
    await writeFile(selection, basename(directory));
    await rename(selection, current);
    return directory;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    await rm(sharedDirectory, { recursive: true, force: true });
    throw error;
  }
}

async function initialize(directory: string, sharedDirectory: string): Promise<void> {
  const profile = await realpath(await mkdtemp(join(tmpdir(), "lode-seed-")));
  try {
    // The daemon's clean idle exit releases the writer lock before another client opens the seed.
    const daemon = serve(profile, { idleMs: 500 });
    const [closed, written] = await Promise.allSettled([daemon, persistSeeds(profile, directory, sharedDirectory)]);
    if (closed.status === "rejected") {
      throw closed.reason;
    }
    if (written.status === "rejected") {
      throw written.reason;
    }
    await writeFile(join(directory, outlinePresetFile), JSON.stringify(written.value));
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}

async function persistOneWorkspace<T>(
  profile: string,
  directory: string,
  name: string,
  populate: (workspace: Workspace) => T,
): Promise<{ id: DocId; result: T }> {
  const connection = await DaemonConnection.connect(profile);
  try {
    const mounted = await connection.request({ type: "mount", directory, create: { name } });
    if (mounted.type !== "mounted") {
      throw new Error("The daemon did not mount the development seed workspace");
    }
    const attached = await connection.request({ type: "attach", workspace: mounted.workspace.id });
    if (attached.type !== "attached") {
      throw new Error("The daemon did not attach the development seed workspace");
    }
    const base = latestSnapshot(directory);
    const opened = await connection.request({
      type: "hello",
      protocol: protocolVersion,
      version: base.version,
      generation: base.generation,
      token: crypto.randomUUID(),
    });
    if (opened.type !== "opened") {
      throw new Error("The daemon did not lease a peer for the development seed");
    }
    const workspace = Workspace.open(base.snapshot, BigInt(opened.lease.peer));
    try {
      const result = populate(workspace);
      const version = workspace.version();
      const ack = await connection.request({
        type: "sync",
        version,
        push: workspace.exportUpdates(opened.version),
      });
      if (ack.type !== "ack" || !coversVersion(ack.version, version)) {
        throw new Error("The daemon did not persist the development seed");
      }
      const released = await connection.request({ type: "release" });
      if (released.type !== "released") {
        throw new Error("The daemon did not release the development seed peer");
      }
      return { id: workspace.id, result };
    } finally {
      workspace.close();
    }
  } finally {
    connection.close();
  }
}

async function persistSeeds(profile: string, directory: string, sharedDirectory: string): Promise<SeedOutlinePreset> {
  const shared = await persistOneWorkspace(profile, sharedDirectory, "团队协作演示", (workspace) => {
    populateSharedTeamSeed(workspace);
  });
  const primary = await persistOneWorkspace(profile, directory, "Lode M2 Seed", (workspace) =>
    populateM2Seed(workspace, { extraWorkspaceIds: [shared.id] }),
  );
  return {
    workspace: primary.id,
    collapsedKeys: primary.result.map(addressKey),
    extraWorkspaces: [sharedDirectory],
  };
}
