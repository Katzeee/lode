// Purpose: Guards pending identity within one copying: a projected owner copied later wins over an earlier lister, an explicit assignment survives the owner's arrival, subjects associate once reached, and the two unresolved end states.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { effectiveHolder, effectivePair } from "../../graph/associations.ts";
import { nameString } from "../../graph/content.ts";
import { child, command, id, replicas, type Replica } from "../../graph/graph.test-support.ts";
import { liveAssocRecords } from "../../graph/relations.ts";
import { ownerOf } from "../../graph/presence.ts";
import { run } from "../../history/history.test-support.ts";
import { relationRecords } from "../../store/facts.ts";
import { tag } from "../../tags/tags.test-support.ts";
import { children, nameAs, template } from "../../projection/projection.test-support.ts";
import { addChild } from "../listing.ts";
import { at, copyIn, copying, lines, listAll } from "./materialize.test-support.ts";

/** Instance I tagged A, whose template child R lists `names` (C then O by default); stored S and Q sit outside. */
function listing(...names: string[]): Replica {
  const [r] = replicas([{ name: "I" }, { name: "S" }, { name: "Q" }]);
  template(r!, "A", "R");
  children(r!, "R", ...(names.length > 0 ? names : ["C", "O"]));
  tag(r!, "I", ["A"]);
  return r!;
}

/** Holders on `host`, each owned by `owner` and unlisted, keyed by subject. */
function holders(r: Replica, host: string, owner: string, pairs: Record<string, string>): void {
  command(
    r,
    Object.values(pairs).map((holder) => child(holder, owner, { listed: false })),
    (cmd) => {
      for (const [subject, holder] of Object.entries(pairs)) {
        relationRecords.write(r.store, id(host), { type: "assoc", subject: id(subject), holder: id(holder) }, cmd);
      }
    },
  );
}

const R = copyIn("R");
const C = copyIn("C");
const O = copyIn("O");

test("a node C and D list by reference before its owner O is copied ends owned by O's copy, listed by reference under both copies", () => {
  const r = listing("C", "D", "O");
  children(r, "O", "X");
  listAll(r, "C", "X");
  listAll(r, "D", "X");
  copying(r, at(id("I"), "R"));
  const X = copyIn("X");
  deepStrictEqual(
    [ownerOf(r, X), lines(r, C), lines(r, copyIn("D")), lines(r, O)],
    [O, [[X, "reference"]], [[X, "reference"]], [[X, "original"]]],
  );
});

test("an explicit assignment cancels a pending owner: C's holder owned by O stays C's when O's copy arrives", () => {
  const r = listing();
  holders(r, "C", "O", { S: "K" });
  copying(r, at(id("I"), "R"));
  const K = copyIn("K");
  deepStrictEqual([ownerOf(r, K), effectivePair(r, K)], [C, { host: C, subject: id("S") }]);
});

test("a subject reached later in the copying, a stored one and a shared one each associate", () => {
  const r = listing();
  children(r, "O", "Y");
  command(r, [child("FD", "R")]);
  tag(r, "FD", ["fieldDefinition"]);
  holders(r, "C", "C", { Y: "K1", S: "K2", FD: "K3" });
  copying(r, at(id("I"), "R"));
  deepStrictEqual(
    ["K1", "K2", "K3"].map((holder) => effectivePair(r, copyIn(holder))),
    [
      { host: C, subject: copyIn("Y") },
      { host: C, subject: id("S") },
      { host: C, subject: id("FD") },
    ],
  );
});

test("intentional difference from the reference system: a copy whose projected owner is never copied ends ownerless, and a later addChild adopts it", () => {
  const r = listing();
  command(r, [child("hidden", "R", { listed: false }), child("D", "hidden")]);
  listAll(r, "R", "D");
  copying(r, at(id("I"), "R"));
  const D = copyIn("D");
  deepStrictEqual(
    [r.store.has(copyIn("hidden")), ownerOf(r, D), lines(r, R).at(-1)],
    [false, undefined, [D, "reference"]],
  );
  run(r, (writer) => addChild(writer, id("Q"), D));
  deepStrictEqual(lines(r, id("Q")), [[D, "original"]]);
});

test("intentional difference from the reference system: a holder whose subject is never reached is copied with its content and no association record", () => {
  const r = listing();
  command(r, [child("Sub", "R", { listed: false })]);
  listAll(r, "Q", "Sub");
  holders(r, "R", "R", { Sub: "K" });
  nameAs(r, "K", "alias");
  copying(r, at(id("I"), "R"));
  const K = copyIn("K");
  deepStrictEqual(
    [r.store.has(copyIn("Sub")), ownerOf(r, K), nameString(r, K), effectivePair(r, K), liveAssocRecords(r, R)],
    [false, R, "alias", undefined, []],
  );
  deepStrictEqual(effectiveHolder(r, id("R"), id("Sub")), id("K"), "the template keeps its pair");
});
