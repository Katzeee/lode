// Purpose: Creates reusable development workspaces directly through the authoritative WorkspaceStore persistence path.

import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { Workspace, type DocId, type NodeId } from "@lode/core";
import { WorkspaceStore } from "@lode/store";
import { latestSnapshot } from "@lode/store/snapshot";
import { populateM2Seed } from "./dev-seed-m2.ts";
import { populateSharedTeamSeed } from "./dev-seed-shared.ts";
import { authorityPeer, openAuthorityReplica } from "./replica-helpers.ts";

export const developmentSeedRoot = resolve(import.meta.dirname, "../../../_local/dev-seed");
const outlinePresetFile = "seed-outline.json";

type SeedOutlinePreset = Readonly<{
  workspace: string;
  expandedPaths?: readonly (readonly NodeId[])[];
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
    const preset = persistSeeds(directory, sharedDirectory);
    await writeFile(join(directory, outlinePresetFile), JSON.stringify(preset));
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

function persistOneWorkspace<T>(
  directory: string,
  name: string,
  populate: (workspace: Workspace) => T,
): { id: DocId; result: T } {
  const store = new WorkspaceStore(directory, () => Workspace.create(authorityPeer, { name }));
  const workspace = openAuthorityReplica(store.snapshot().snapshot, store.updates());
  try {
    const before = workspace.version();
    const result = populate(workspace);
    const update = workspace.exportUpdates(before);
    store.appendAuthority(update);
    store.compact(workspace);
    return { id: workspace.id, result };
  } finally {
    workspace.close();
    store.close();
  }
}

function persistSeeds(directory: string, sharedDirectory: string): SeedOutlinePreset {
  const shared = persistOneWorkspace(sharedDirectory, "团队协作演示", (workspace) => {
    populateSharedTeamSeed(workspace);
  });
  const primary = persistOneWorkspace(directory, "Lode M2 Seed", (workspace) =>
    populateM2Seed(workspace, { extraWorkspaceIds: [shared.id] }),
  );
  return {
    workspace: primary.id,
    expandedPaths: primary.result,
    extraWorkspaces: [sharedDirectory],
  };
}
