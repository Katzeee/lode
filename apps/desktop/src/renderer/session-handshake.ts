// Purpose: Performs the initial and reconnect daemon handshake against the latest read-only SQLite snapshot.

import { Workspace } from "@lode/core";
import { protocolVersion, type Opened } from "@lode/daemon/protocol";
import type { StoredSnapshot } from "@lode/store/snapshot";
import type { WorkspaceConnection } from "../bridge.ts";

const readerPeer = 0xffff_ffff_ffff_fffen;

export async function raceWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), Math.max(0, timeoutMs));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function establishSession(
  desktop: WorkspaceConnection,
  token: string,
  peer?: number,
): Promise<{ base: Workspace; opened: Opened }> {
  await desktop.connect();
  for (let attempt = 0; attempt < 5; attempt++) {
    const stored: StoredSnapshot = desktop.snapshot();
    const opened = await desktop.request({
      type: "hello",
      protocol: protocolVersion,
      generation: stored.generation,
      version: stored.version,
      token,
      peer,
    });
    if (opened.type === "refresh") {
      continue;
    }
    if (opened.type !== "opened") {
      throw new Error(opened.type === "error" ? opened.message : "The daemon did not grant a workspace lease");
    }
    const base = Workspace.open(stored.snapshot, readerPeer);
    try {
      for (const frame of opened.updates) {
        base.importUpdates(frame);
      }
      return { base, opened };
    } catch (error) {
      base.close();
      throw error;
    }
  }
  throw new Error("The workspace snapshot changed repeatedly while opening");
}
