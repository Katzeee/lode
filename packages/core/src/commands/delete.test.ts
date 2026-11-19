// Purpose: Guards occurrence deletion: removing a reference keeps the node and its other occurrences, deleting an original sends it to the top of Trash with its owned subtree and their owners while references keep naming it, and bringing it back from a reference relists nothing at the old place; and a holder deleted directly from its owner stays associated, a deletion from Trash or of a projection being refused.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { command, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, occurrences } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import { insertListing } from "../store/listings.ts";
import { writeSupport } from "../store/records.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { exec, named, typed } from "./commands.test-support.ts";
import { at } from "../operations/materialize/materialize.test-support.ts";
import { template } from "../projection/projection.test-support.ts";
import { tag } from "../tags/tags.test-support.ts";
import { effectiveHolder } from "../graph/associations.ts";
import { mention } from "../operations/materialize/materialize.test-support.ts";
import { nameAs } from "../projection/projection.test-support.ts";
import { associate, version } from "./commands.test-support.ts";
import { deleteFromOwner, deleteOccurrence } from "./delete.ts";
import { promote } from "./ownership.ts";
import { editText } from "./text.ts";

const home = id("home");
const trash = id("trash");
const T = id("T");
const A = id("A");
const B = id("B");
const C = id("C");
const G = id("G");

const links = (r: Replica, parent: string) => occurrences(r, id(parent)).map((o) => [o.node, o.link]);

/** REFERENCE-02: Home owns T, which owns C, which owns G; A and B reference T. */
function referenced(): Replica {
  const [r] = workspace([
    { name: "A", parent: "home" },
    { name: "B", parent: "home" },
    { name: "T", parent: "home" },
    { name: "C", parent: "T" },
    { name: "G", parent: "C" },
  ]);
  command(r!, [], (cmd) => {
    for (const parent of [A, B]) {
      insertListing(r!.store, parent, T);
      writeSupport(r!.store, parent, cmd);
    }
  });
  return r!;
}

test("A1, REFERENCE-02: a node keeps its identity through a reference's removal, its original's deletion and its return from a reference", () => {
  const r = referenced();
  exec(r, editText, T, typed("renamed"));
  strictEqual(exec(r, deleteOccurrence, { parent: A, node: T }), true);
  deepStrictEqual([links(r, "A"), links(r, "B"), ownerOf(r, T)], [[], [[T, "reference"]], home]);

  strictEqual(exec(r, deleteOccurrence, { parent: home, node: T }), true);
  deepStrictEqual(
    [ownerOf(r, T), listedNodes(r, trash)[0], listedNodes(r, home).includes(T), links(r, "B"), named(r, T)],
    [trash, T, false, [[T, "reference"]], "renamed"],
  );
  deepStrictEqual(
    [ownerOf(r, C), ownerOf(r, G), listedNodes(r, T), listedNodes(r, C)],
    [T, C, [C], [G]],
    "the owned subtree keeps its owners",
  );

  strictEqual(exec(r, promote, { parent: B, node: T }), true);
  deepStrictEqual(
    [ownerOf(r, T), links(r, "B"), listedNodes(r, home).includes(T), links(r, "trash")[0], ownerOf(r, C)],
    [B, [[T, "original"]], false, [T, "reference"], T],
  );
  history(r).undo();
  history(r).undo();
  deepStrictEqual(
    [ownerOf(r, T), listedNodes(r, home).includes(T), listedNodes(r, trash).includes(T)],
    [home, true, false],
  );
});

test("a projected occurrence is deleted from an ordinary parent, and refused from Trash before any copy is made", () => {
  for (const parent of ["I", "trash"]) {
    const [r] = workspace([{ name: "I", parent: "home" }]);
    template(r!, "A", "c");
    tag(r!, parent, ["A"]);
    const before = [r!.store.doc.oplogVersion().toJSON(), [...r!.store.ownership.ids()].sort(), history(r!).canUndo()];
    const result = exec(r!, deleteOccurrence, { parent: id(parent), node: at(id(parent), "c") });
    if (parent === "trash") {
      deepStrictEqual(
        [result, r!.store.doc.oplogVersion().toJSON(), [...r!.store.ownership.ids()].sort(), history(r!).canUndo()],
        [false, ...before],
      );
    } else {
      strictEqual(result, true);
    }
  }
});

test("ALIAS-DIRECT-01: a holder deleted directly goes to the top of Trash and stays associated with its name; Undo brings it back; deleting it again from Trash is refused", () => {
  const [r] = workspace([
    { name: "H", parent: "home" },
    { name: "S", parent: "home" },
    { name: "K", parent: "H", listed: false },
  ]);
  const [H, S, K] = [id("H"), id("S"), id("K")];
  mention(r!, "H", "S");
  associate(r!, "H", "S", "K");
  nameAs(r!, "K", "alias");
  strictEqual(exec(r!, deleteFromOwner, K), true);
  deepStrictEqual(
    [ownerOf(r!, K), listedNodes(r!, trash)[0], effectiveHolder(r!, H, S), named(r!, K)],
    [trash, K, K, "alias"],
  );
  const before = version(r!);
  strictEqual(exec(r!, deleteFromOwner, K), false);
  deepStrictEqual(version(r!), before);

  history(r!).undo();
  deepStrictEqual([ownerOf(r!, K), listedNodes(r!, trash).includes(K), effectiveHolder(r!, H, S)], [H, false, K]);
});

test("a projected node is not deleted from its owner on its own page, and nothing is copied", () => {
  const [r] = workspace([{ name: "I", parent: "home" }]);
  template(r!, "A", "c");
  tag(r!, "I", ["A"]);
  const before = version(r!);
  strictEqual(exec(r!, deleteFromOwner, at(id("I"), "c")), false);
  deepStrictEqual(version(r!), before);
});
