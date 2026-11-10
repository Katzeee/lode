// Purpose: Builds materialization test fixtures: projected addresses in an instance, their derived copy ids, and one-command copying.

import { occurrences } from "../../graph/occurrences.ts";
import { child, command, id, replicas, type Replica } from "../../graph/graph.test-support.ts";
import { run } from "../../history/history.test-support.ts";
import { insertListing } from "../../store/listings.ts";
import type { NodeId } from "../../store/node-id.ts";
import { nameText, writeMention } from "../../store/text.ts";
import { tag } from "../../tags/tags.test-support.ts";
import { copyId, type NodeAddress, type Projected } from "../../projection/address.ts";
import { children, template } from "../../projection/projection.test-support.ts";
import { writeSupport } from "../../store/records.ts";
import { send } from "../../store/replicas.test-support.ts";
import { materialize } from "./materialize.ts";

/** The projection of `source` in `instance`, started from template child `root`. */
export const at = (instance: NodeAddress, source: string, root = source): Projected => ({
  instance,
  root: id(root),
  source: id(source),
  mode: "template",
});

/** The first copy id of the projection of `source` in I, root R. */
export const copyIn = (source: string, root = "R", instance: NodeAddress = id("I")): NodeId =>
  copyId(at(instance, source, root));

/** Materializes `address` as one command. */
export const copying = (r: Replica, address: Projected): NodeId | undefined =>
  run(r, (writer) => materialize(writer, address));

export const lines = (r: Replica, parent: NodeId) =>
  occurrences(r, parent).map((occurrence) => [occurrence.node, occurrence.link] as const);

/** Lists each target under `parent`, in order, as one command. */
export function listAll(r: Replica, parent: string, ...targets: string[]): void {
  command(r, [], (cmd) => {
    for (const target of targets) {
      insertListing(r.store, id(parent), id(target));
    }
    writeSupport(r.store, id(parent), cmd);
  });
}

/** Writes one mention of each target into `host`'s name, as one command. */
export function mention(r: Replica, host: string, ...targets: string[]): void {
  command(r, [], (cmd) => {
    for (const [index, target] of targets.entries()) {
      writeMention(nameText(r.store, id(host)), index, id(target));
    }
    writeSupport(r.store, id(host), cmd);
  });
}

/**
 * Instance I tagged A; A's template child R owns c, c owns d; R also lists d by reference and X, a
 * stored ownerless node, and owns the unlisted local definition E of its field tuple T, which holds v.
 * N, under R, mentions c and X.
 */
export function fixture(peers?: bigint[]): Replica[] {
  const rs = replicas([{ name: "I" }, { name: "X" }], peers);
  const r = rs[0]!;
  template(r, "A", "R");
  children(r, "R", "c");
  children(r, "c", "d");
  listAll(r, "R", "d", "X");
  command(r, [
    child("E", "R", { listed: false }),
    child("T", "R", { kind: "tuple", tupleDefinitionId: id("E") }),
    child("v", "T"),
    child("N", "R"),
  ]);
  mention(r, "N", "c", "X");
  tag(r, "I", ["A"]);
  for (const other of rs.slice(1)) {
    send(r, other);
  }
  return rs;
}
