// Purpose: Implements observed-command causal frontier storage over a node's Loro facts map.

import type { LoroMap, PeerID, Value } from "loro-crdt";
import { counterOf, peerOf, type CommandId } from "./command-id.ts";
import type { ReadableFacts } from "./facts-cache.ts";

export type CausalEntry<V> = { command: CommandId; observed: Record<string, number>; value: V };

/** The candidate order of writers: numeric, so peer 9 comes before peer 10. */
export function comparePeers(a: PeerID, b: PeerID): number {
  const difference = BigInt(a) - BigInt(b);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export const compareCommands = (a: CommandId, b: CommandId): number =>
  comparePeers(peerOf(a), peerOf(b)) || counterOf(b) - counterOf(a);

export function keysWithPrefix(facts: ReadableFacts | undefined, prefix: string): string[] {
  return (facts?.keys() ?? []).filter((key) => key.startsWith(prefix));
}

export function readCausalEntries<V>(facts: ReadableFacts | undefined, prefix: string): CausalEntry<V>[] {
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

export function readCausalValue<V>(
  facts: ReadableFacts | undefined,
  prefix: string,
  compare: (a: CausalEntry<V>, b: CausalEntry<V>) => number = (a, b) => compareCommands(a.command, b.command),
): V | undefined {
  return causalFrontier(readCausalEntries<V>(facts, prefix)).sort(compare)[0]?.value;
}

function causalScopes(facts: ReadableFacts | undefined, base: string): Set<string> {
  const scopes = new Set<string>();
  for (const key of keysWithPrefix(facts, base)) {
    const rest = key.slice(base.length);
    const sep = rest.indexOf("|");
    if (sep > 0) {
      scopes.add(rest.slice(0, sep));
    }
  }
  return scopes;
}

/** Reads every resolved `<base><scope>|` causal register under `facts` as `[scope, value]` pairs. */
export function readAllCausalScopeEntries<V>(facts: ReadableFacts | undefined, base: string): [string, V][] {
  const entries: [string, V][] = [];
  for (const scope of causalScopes(facts, base)) {
    const value = readCausalValue<V>(facts, `${base}${scope}|`);
    if (value !== undefined) {
      entries.push([scope, value]);
    }
  }
  return entries;
}

/** Reads every resolved `<base><scope>|` causal register under `facts`. */
export function readAllCausalScopes<V>(facts: ReadableFacts | undefined, base: string): V[] {
  return readAllCausalScopeEntries<V>(facts, base).map(([, value]) => value);
}

/** Writes `value` into every observed `<base><scope>|` causal register under `facts`. */
export function writeAllCausalScopes<V>(facts: LoroMap, base: string, command: CommandId, value: V): void {
  for (const scope of causalScopes(facts, base)) {
    writeCausalEntry(facts, `${base}${scope}|`, command, value);
  }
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
