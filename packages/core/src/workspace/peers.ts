// Purpose: Leases each workspace peer across local runtimes and records the history needed for clean reuse.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LoroDoc } from "loro-crdt";
import type { DocId } from "../store/doc-id.ts";
import { sessionAt, type PeerHistory } from "./peer-history.ts";

const LORO_RESERVED_PEER = 0xffff_ffff_ffff_ffffn;

type PeerRecord = { readonly session: string; readonly counter: number };
export type PeerLease = { close(history: PeerHistory | undefined): void };

/** Reserves a peer until clean close, including against local workers and processes of this workspace. */
export function reservePeer(doc: LoroDoc, workspace: DocId, peer: bigint, history: PeerHistory | undefined): PeerLease {
  if (peer <= 0n || peer >= LORO_RESERVED_PEER) {
    throw new RangeError("a replica peer id must be between 1 and 2^64 - 2; peer 0 is reserved for genesis");
  }
  const workspaceKey = createHash("sha256").update(workspace).digest("hex");
  const directory = join(homedir(), ".lode", "peer-leases", workspaceKey);
  mkdirSync(directory, { recursive: true });
  const active = join(directory, `${peer}.active`);
  const recordFile = join(directory, `${peer}.json`);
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
  let previous: PeerRecord | undefined;
  try {
    const current = counterOf(doc, peer);
    previous = readRecord(recordFile);
    if (current < (previous?.counter ?? 0)) {
      throw new Error(`this workspace snapshot is missing history for peer ${peer}`);
    }
    if (
      (previous === undefined && history !== undefined) ||
      (previous !== undefined &&
        (history === undefined || sessionAt(history, previous.counter - 1) !== previous.session))
    ) {
      throw new Error(`peer ${peer} in this workspace snapshot belongs to a different replica lease`);
    }
    if ((history?.end ?? 0) !== current) {
      throw new Error(`this workspace snapshot is missing applied history for peer ${peer}`);
    }
    doc.setPeerId(peer);
  } catch (error) {
    rmdirSync(active);
    throw error;
  }

  return {
    close(current) {
      if (current !== undefined && current.end > (previous?.counter ?? 0)) {
        const staged = join(active, "record");
        const record: PeerRecord = { session: current.sessions.at(-1)!.id, counter: current.end };
        writeFileSync(staged, JSON.stringify(record));
        renameSync(staged, recordFile);
      }
      rmdirSync(active);
    },
  };
}

function readRecord(path: string): PeerRecord | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (hasCode(error, "ENOENT")) {
      return undefined;
    }
    throw error;
  }
  const record: unknown = JSON.parse(text);
  if (
    typeof record !== "object" ||
    record === null ||
    !("session" in record) ||
    typeof record.session !== "string" ||
    record.session === "" ||
    !("counter" in record) ||
    typeof record.counter !== "number" ||
    !Number.isSafeInteger(record.counter) ||
    record.counter < 1
  ) {
    throw new Error("the peer's stored lease record is invalid");
  }
  return { session: record.session, counter: record.counter };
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
