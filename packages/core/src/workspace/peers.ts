// Purpose: Leases each workspace peer across local runtimes and records the history needed for clean reuse.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LoroDoc } from "loro-crdt";
import type { DocId } from "../store/doc-id.ts";

const LORO_RESERVED_PEER = 0xffff_ffff_ffff_ffffn;

/** Reserves a peer until clean close, including against local workers and processes of this workspace. */
export function reservePeer(doc: LoroDoc, workspace: DocId, peer: bigint): () => void {
  if (peer <= 0n || peer >= LORO_RESERVED_PEER) {
    throw new RangeError("a replica peer id must be between 1 and 2^64 - 2; peer 0 is reserved for genesis");
  }
  const workspaceKey = createHash("sha256").update(workspace).digest("hex");
  const directory = join(homedir(), ".lode", "peer-leases", workspaceKey);
  mkdirSync(directory, { recursive: true });
  const active = join(directory, `${peer}.active`);
  const counterFile = join(directory, `${peer}.counter`);
  try {
    mkdirSync(active);
  } catch (error) {
    if (hasCode(error, "EEXIST")) {
      throw new Error(`peer ${peer} already belongs to an open or uncleanly closed replica of this workspace`, {
        cause: error,
      });
    }
    throw error;
  }
  let previous: number;
  try {
    previous = readCounter(counterFile);
    if (counterOf(doc, peer) < previous) {
      throw new Error(`this workspace snapshot is missing history for peer ${peer}`);
    }
    doc.setPeerId(peer);
  } catch (error) {
    rmdirSync(active);
    throw error;
  }

  return () => {
    const counter = counterOf(doc, peer);
    if (counter > previous) {
      const staged = join(active, "counter");
      writeFileSync(staged, String(counter));
      renameSync(staged, counterFile);
    }
    rmdirSync(active);
  };
}

function readCounter(path: string): number {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (hasCode(error, "ENOENT")) {
      return 0;
    }
    throw error;
  }
  const counter = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(counter)) {
    throw new Error("the peer's stored counter is invalid");
  }
  return counter;
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

function counterOf(doc: LoroDoc, peer: bigint): number {
  const version = doc.oplogVersion();
  try {
    return version.get(peer) ?? 0;
  } finally {
    version.free();
  }
}
