// Purpose: Reads and writes per-command linked workspace entries on a workspace root's facts map.

import type { LoroMap } from "loro-crdt";
import { keysWithPrefix } from "./causal-register.ts";
import { peerOf, type CommandId } from "./command-id.ts";
import type { DocId } from "./doc-id.ts";

const LINKED_SPACE = "linkedSpace|";

/** Reads all linked workspace ids recorded on `facts`, sorted deterministically. */
export function readLinkedWorkspaces(facts: LoroMap | undefined): DocId[] {
  const ids = new Set<DocId>();
  for (const key of keysWithPrefix(facts, LINKED_SPACE)) {
    const rest = key.slice(LINKED_SPACE.length);
    const sep = rest.lastIndexOf("|");
    if (sep > 0) {
      ids.add(rest.slice(0, sep) as DocId);
    }
  }
  return [...ids].sort();
}

/** Records `workspace` under `command`'s peer, replacing earlier keys by that peer for the same workspace. */
export function addLinkedWorkspace(facts: LoroMap, workspace: DocId, command: CommandId): void {
  const peer = peerOf(command);
  const prefix = `${LINKED_SPACE}${workspace}|`;
  for (const key of keysWithPrefix(facts, prefix)) {
    if (peerOf(key.slice(prefix.length) as CommandId) === peer) {
      facts.delete(key);
    }
  }
  facts.set(`${prefix}${command}`, true);
}

/** Deletes all observed linked workspace keys for `workspace` on `facts`. */
export function removeLinkedWorkspace(facts: LoroMap | undefined, workspace: DocId): void {
  if (facts === undefined) {
    return;
  }
  const prefix = `${LINKED_SPACE}${workspace}|`;
  for (const key of keysWithPrefix(facts, prefix)) {
    facts.delete(key);
  }
}
