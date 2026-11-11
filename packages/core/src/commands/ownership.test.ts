// Purpose: Guards ownership commands: promotion makes the reference's parent the owner while every parent keeps its listing, alone and concurrently, is refused for a root-owned node and writes nothing for the current owner; publishing moves a local definition into Schema, listed, while every tuple keeps it as its endpoint.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { child, command, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, occurrences } from "../graph/occurrences.ts";
import { ownerOf, tupleDefinitionRead } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import { isPresent, sourceRead } from "../graph/presence.ts";
import { insertListing } from "../store/listings.ts";
import { writeSupport } from "../store/records.ts";
import { sync } from "../store/replicas.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { at, copyIn, listAll } from "../operations/materialize/materialize.test-support.ts";
import { exec, I, tagged, version } from "./commands.test-support.ts";
import { move } from "./outline.ts";
import { promote, publish } from "./ownership.ts";

const A = id("A");
const B = id("B");
const D = id("D");
const T = id("T");
const Z = id("Z");
const root = id("root");
const schema = id("schema");

const links = (r: Replica, parent: string) => occurrences(r, id(parent)).map((o) => [o.node, o.link]);

/** PROMOTE-MOVE-01: O owns T, which owns Z; A and B reference T; D is empty. */
function promotable(peers?: bigint[]): Replica[] {
  const rs = workspace(
    [
      { name: "O", parent: "home" },
      { name: "A", parent: "home" },
      { name: "B", parent: "home" },
      { name: "D", parent: "home" },
      { name: "T", parent: "O" },
      { name: "Z", parent: "T" },
    ],
    peers,
  );
  for (const r of rs) {
    command(r, [], (cmd) => {
      for (const parent of [A, B]) {
        insertListing(r.store, parent, T);
        writeSupport(r.store, parent, cmd);
      }
    });
  }
  return rs;
}

test("PROMOTE-MOVE-01: promotion makes the reference's parent the owner and keeps every listing; moving the new original then leaves the others", () => {
  const [r] = promotable();
  strictEqual(exec(r!, promote, { parent: A, node: T }), true);
  deepStrictEqual(
    [ownerOf(r!, T), links(r!, "O"), links(r!, "A"), links(r!, "B"), ownerOf(r!, Z)],
    [A, [[T, "reference"]], [[T, "original"]], [[T, "reference"]], T],
  );
  strictEqual(exec(r!, move, { parent: A, node: T }, D), true);
  deepStrictEqual(
    [ownerOf(r!, T), links(r!, "O"), links(r!, "A"), links(r!, "B"), links(r!, "D"), ownerOf(r!, Z)],
    [D, [[T, "reference"]], [], [[T, "reference"]], [[T, "original"]], T],
  );
});

for (const peers of [
  [1n, 2n],
  [2n, 1n],
]) {
  test(`A15: concurrent promotions keep every listing, read once with one original (peers ${peers.join(", ")})`, () => {
    const [a, b] = promotable(peers);
    exec(a!, promote, { parent: A, node: T });
    exec(b!, promote, { parent: B, node: T });
    sync(a!, b!);
    for (const r of [a!, b!]) {
      const all = ["O", "A", "B"].map((parent) => links(r, parent));
      deepStrictEqual(
        all.map((list) => list.map(([node]) => node)),
        [[T], [T], [T]],
      );
      strictEqual(all.flat().filter(([, link]) => link === "original").length, 1);
    }
  });
}

test("promotion is refused for a node the root owns, and writes nothing for the parent that already owns it", () => {
  const [r] = workspace([
    { name: "T", parent: "root" },
    { name: "A", parent: "home" },
  ]);
  command(r!, [], (cmd) => {
    insertListing(r!.store, A, T);
    writeSupport(r!.store, A, cmd);
  });
  const before = version(r!);
  deepStrictEqual(
    [
      exec(r!, promote, { parent: A, node: T }),
      exec(r!, promote, { parent: root, node: T }),
      version(r!),
      history(r!).canUndo(),
    ],
    [false, false, before, false],
  );
  deepStrictEqual([ownerOf(r!, T), links(r!, "A")], [root, [[T, "reference"]]]);
});

test("SCHEMA-ENTRY-01: publishing moves a local definition into Schema, listed, and every tuple keeps it as its endpoint", () => {
  const [r] = workspace([
    { name: "Tag", parent: "home" },
    { name: "I", parent: "home" },
  ]);
  command(r!, [
    child("Field", "Tag", { kind: "tuple", tupleDefinitionId: id("F") }),
    child("F", "Field", { listed: false }),
    child("Use", "I", { kind: "tuple", tupleDefinitionId: id("F") }),
  ]);
  strictEqual(exec(r!, publish, id("F")), true);
  deepStrictEqual(
    [ownerOf(r!, id("F")), listedNodes(r!, schema).at(-1), ownerOf(r!, id("Field"))],
    [schema, id("F"), id("Tag")],
  );
  deepStrictEqual(
    ["Field", "Use"].map((tuple) => tupleDefinitionRead(r!, id(tuple))),
    [id("F"), id("F")],
  );

  const before = version(r!);
  strictEqual(exec(r!, publish, id("F")), false);
  deepStrictEqual(version(r!), before);
  history(r!).undo();
  deepStrictEqual([ownerOf(r!, id("F")), listedNodes(r!, schema).includes(id("F"))], [id("Field"), false]);
});

test("promotion reports the adoption its parent's materialization already performed, and Undo restores the ownerless node", () => {
  const [r] = tagged(["R"], [{ name: "X" }]);
  listAll(r!, "R", "X");
  strictEqual(ownerOf(r!, id("X")), undefined);
  strictEqual(exec(r!, promote, { parent: at(I, "R"), node: id("X") }), true);
  deepStrictEqual([ownerOf(r!, id("X")), sourceRead(r!, id("X"))], [copyIn("R"), undefined]);
  history(r!).undo();
  deepStrictEqual([ownerOf(r!, id("X")), isPresent(r!, copyIn("R"))], [undefined, false]);
});

test("promoting a stored system node into a projected parent is refused from reads, so no copy is made", () => {
  const [r] = tagged(["R"]);
  listAll(r!, "R", "doc:supertag:meta:tags");
  const before = [version(r!), [...r!.store.ownership.ids()].sort(), history(r!).canUndo()];
  deepStrictEqual(
    [
      exec(r!, promote, { parent: at(I, "R"), node: id("doc:supertag:meta:tags") }),
      version(r!),
      [...r!.store.ownership.ids()].sort(),
      history(r!).canUndo(),
    ],
    [false, ...before],
  );
});
