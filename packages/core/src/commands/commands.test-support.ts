// Purpose: Runs commands on test replicas, associates holders directly, and builds a tagged instance whose template child shows as a projected line.

import type { Delta } from "loro-crdt";
import { nameString } from "../graph/content.ts";
import { command, id, type Replica } from "../graph/graph.test-support.ts";
import { history } from "../history/history.test-support.ts";
import type { NodeId } from "../store/node-id.ts";
import { relationRecords, support } from "../store/facts.ts";
import { nameText, writeMention } from "../store/text.ts";
import { send } from "../store/replicas.test-support.ts";
import { tag } from "../tags/tags.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { nameAs, template } from "../projection/projection.test-support.ts";
import { runCommand, type Command } from "./run.ts";

/** Runs `command` as one command of the replica's history. */
export function exec<Args extends readonly unknown[], Result>(
  r: Replica,
  command: Command<Args, Result>,
  ...args: Args
): Result {
  return runCommand(history(r), command, ...args);
}

/** Associates `holder` with (`host`, `subject`) by writing the record directly, as one command. */
export function associate(r: Replica, host: string, subject: string, holder: string): void {
  command(r, [], (cmd) => {
    relationRecords.write(r.store, id(host), { type: "assoc", subject: id(subject), holder: id(holder) }, cmd);
    support.write(r.store, id(host), cmd);
  });
}

/** Writes `parts` as the host's name: text runs, and `@X` for a mention of node X. */
export function writeName(r: Replica, host: string, parts: string[]): void {
  command(r, [], (cmd) => {
    const text = nameText(r.store, id(host));
    let index = 0;
    for (const part of parts) {
      if (part.startsWith("@")) {
        writeMention(text, index, id(part.slice(1)));
        index += 1;
      } else {
        text.insert(index, part);
        index += part.length;
      }
    }
    support.write(r.store, id(host), cmd);
  });
}

/** Inserts `text` at `index`. */
export const typed = (text: string, index = 0): Delta<string>[] =>
  index === 0 ? [{ insert: text }] : [{ retain: index }, { insert: text }];

export const version = (r: Replica) => r.store.doc.oplogVersion().toJSON();

export const named = (r: Replica, node: NodeId) => nameString(r, node);

/**
 * Genesis replicas whose Home holds instances I and J, both tagged A, whose template children are
 * `children`, each named after itself, plus `nodes`.
 */
export function tagged(
  children: string[],
  nodes: { name: string; parent?: string; listed?: boolean }[] = [],
  peers?: bigint[],
): Replica[] {
  const rs = workspace([{ name: "I", parent: "home" }, { name: "J", parent: "home" }, ...nodes], peers);
  const r = rs[0]!;
  template(r, "A", ...children);
  tag(r, "I", ["A"]);
  tag(r, "J", ["A"]);
  for (const other of rs.slice(1)) {
    send(r, other);
  }
  return rs;
}

export const I = id("I");
export const J = id("J");

export type Spec = { name: string; parent?: string; listed?: boolean; text?: string };

/** A genesis workspace holding `nodes`, each named `text` when given, on every replica. */
export function outline(nodes: Spec[], peers?: bigint[]): Replica[] {
  const rs = workspace(nodes, peers);
  for (const node of nodes.filter((each) => each.text !== undefined)) {
    nameAs(rs[0]!, node.name, node.text!);
  }
  for (const other of rs.slice(1)) {
    send(rs[0]!, other);
  }
  return rs;
}

/** What a refused command must leave as it was: the document version, the allocated ids and the history. */
export const untouched = (r: Replica) => [version(r), [...r.store.ownership.ids()].sort(), history(r).canUndo()];
