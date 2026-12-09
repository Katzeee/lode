// Purpose: Implements per-command contribution storage over a node's Loro facts map so concurrent assertions merge and observed removals isolate Undo.

import type { LoroMap } from "loro-crdt";
import { peerOf, type CommandId } from "./command-id.ts";
import type { ReadableFacts } from "./facts-cache.ts";

export type CommandRecord<R> = R & { key: string; command: CommandId };

export type RecordCodec<R> = {
  key(record: R, command: CommandId): string;
  /** The record a key encodes, or undefined for a key that is not one. */
  parse(key: string): CommandRecord<R> | undefined;
  same(a: R, b: R): boolean;
};

export function readCommandRecords<R>(facts: ReadableFacts | undefined, codec: RecordCodec<R>): CommandRecord<R>[] {
  return (facts?.keys() ?? []).flatMap((key) => codec.parse(key) ?? []);
}

export function writeCommandRecord<R>(facts: LoroMap, codec: RecordCodec<R>, record: R, command: CommandId): void {
  const peer = peerOf(command);
  for (const stored of readCommandRecords(facts, codec)) {
    if (codec.same(stored, record) && peerOf(stored.command) === peer) {
      facts.delete(stored.key);
    }
  }
  facts.set(codec.key(record, command), true);
}

export function removeCommandRecords<R>(facts: LoroMap, observed: readonly CommandRecord<R>[]): void {
  for (const stored of observed) {
    facts.delete(stored.key);
  }
}
