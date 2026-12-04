// Purpose: Exercises injected filesystem leases across isolated test runtimes.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PeerLeaseAuthority, PeerRecord } from "./peers.ts";

export const makeTestLease =
  (home: string): PeerLeaseAuthority =>
  (workspace, peer) => {
    const workspaceKey = createHash("sha256").update(workspace).digest("hex");
    const directory = join(home, ".lode", "peer-leases", workspaceKey);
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
      previous = readRecord(recordFile);
    } catch (error) {
      rmdirSync(active);
      throw error;
    }

    return {
      previous,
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
  };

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
