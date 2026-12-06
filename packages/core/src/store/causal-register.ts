// Purpose: Implements observed-command causal frontier storage over a node's Loro facts map.

import type { LoroMap, PeerID, Value } from "loro-crdt";
import { counterOf, peerOf, type CommandId } from "./command-id.ts";

export type CausalEntry<V> = { command: CommandId; observed: Record<string, number>; value: V };

/** The candidate order of writers: numeric, so peer 9 comes before peer 10. */
export function comparePeers(a: PeerID, b: PeerID): number {
  const difference = BigInt(a) - BigInt(b);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export const compareCommands = (a: CommandId, b: CommandId): number =>
  comparePeers(peerOf(a), peerOf(b)) || counterOf(b) - counterOf(a);

export function keysWithPrefix(facts: LoroMap | undefined, prefix: string): string[] {
  return ((facts?.keys() as string[] | undefined) ?? []).filter((key) => key.startsWith(prefix));
}

export function readCausalEntries<V>(facts: LoroMap | undefined, prefix: string): CausalEntry<V>[] {
  return keysWithPrefix(facts, prefix).map((key) => ({
    command: key.slice(prefix.length) as CommandId,
    ...(facts!.get(key) as Omit<CausalEntry<V>, "command">),
  }));
}

/** Filters to entries not causally observed by any other surviving entry. */
export function causalFrontier<V>(entries: readonly CausalEntry<V>[]): CausalEntry<V>[] {
  return entries.filter(
    ({ command }) => !entries.some(({ observed }) => (observed[peerOf(command)] ?? -1) >= counterOf(command)),
  );
}

/**
 * Writes a causal entry under `prefix + command`, transitively observing and deleting visible
 * predecessors so later edits supersede earlier ones even if a remote Undo restores a predecessor.
 */
export function writeCausalEntry<V>(facts: LoroMap, prefix: string, command: CommandId, value: V): void {
  const observed: Record<string, number> = {};
  const observe = (peer: string, counter: number) => {
    observed[peer] = Math.max(observed[peer] ?? -1, counter);
  };
  for (const previous of readCausalEntries<V>(facts, prefix)) {
    for (const [peer, counter] of Object.entries(previous.observed)) {
      observe(peer, counter);
    }
    if (previous.command !== command) {
      observe(peerOf(previous.command), counterOf(previous.command));
      facts.delete(prefix + previous.command);
    }
  }
  facts.set(prefix + command, { observed, value } as unknown as Value);
}
