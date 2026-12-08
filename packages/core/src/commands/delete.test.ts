// Purpose: Guards occurrence deletion: removing a reference keeps the node and its other occurrences, deleting an original sends it to the top of Trash with its owned subtree and their owners while references keep naming it, and bringing it back from a reference relists nothing at the old place; and a holder deleted directly from its owner stays associated, a deletion from Trash or of a projection being refused.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { command, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, occurrences } from "../graph/occurrences.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import { insertListing } from "../store/listings.ts";
import { support } from "../store/facts.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { exec, named, typed } from "./commands.test-support.ts";
import { at } from "../operations/materialize/materialize.test-support.ts";
import { template } from "../projection/projection.test-support.ts";
import { tag } from "../tags/tags.test-support.ts";
import { effectiveHolder } from "../graph/associations.ts";
import { mention } from "../operations/materialize/materialize.test-support.ts";
import { nameAs } from "../projection/projection.test-support.ts";
import { associate, version } from "./commands.test-support.ts";
import { effectiveShowCheckbox } from "../done/reads.ts";
import { readNodeView } from "../views/reads.ts";
import { setShowCheckbox } from "./done.ts";
import { setViewType } from "./views.ts";
import { deleteFromOwner, deleteOccurrence, deleteOccurrences } from "./delete.ts";
import { convertToSearch } from "./search.ts";
import { insertReference } from "./reference.ts";
import { searchQueryAt } from "../search/reads.ts";
import { readDocId } from "../store/doc-id.ts";
import { copyId } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { create } from "./outline.ts";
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
      support.write(r!.store, parent, cmd);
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

test("deleteOccurrences deletes multiple occurrences in one undo step and keeps descendants under a deleted original regardless of input order", () => {
  const [r] = workspace([
    { name: "P", parent: "home" },
    { name: "C", parent: "P" },
    { name: "Q", parent: "home" },
  ]);
  const [P, C, Q] = [id("P"), id("C"), id("Q")];
  // Pass child before parent to confirm ancestor-skipping is independent of input order.
  strictEqual(
    exec(r!, deleteOccurrences, [
      { parent: P, node: C },
      { parent: home, node: P },
      { parent: home, node: Q },
    ]),
    true,
  );
  deepStrictEqual(listedNodes(r!, home), []);
  // C stays owned by P inside Trash rather than being lifted to Trash root.
  deepStrictEqual([ownerOf(r!, P), ownerOf(r!, C), ownerOf(r!, Q)], [trash, P, trash]);
  deepStrictEqual(listedNodes(r!, trash), [Q, P]);

  history(r!).undo();
  deepStrictEqual(listedNodes(r!, home), [P, Q]);
  deepStrictEqual([ownerOf(r!, P), ownerOf(r!, C), ownerOf(r!, Q)], [home, P, home]);
});

test("deleteOccurrences on a projected parent and its projected child keeps the child owned by the parent in Trash regardless of input order", () => {
  for (const childFirst of [false, true]) {
    const [r] = workspace([{ name: "I", parent: "home" }]);
    template(r!, "A", "R");
    const rId = id("R");
    const cId = exec(r!, create, rId)!;
    tag(r!, "I", ["A"]);

    const projR = at(id("I"), "R");
    const projC = { instance: id("I"), root: rId, source: cId, mode: "template" as const };
    const targets = childFirst
      ? [
          { parent: projR, node: projC },
          { parent: id("I"), node: projR },
        ]
      : [
          { parent: id("I"), node: projR },
          { parent: projR, node: projC },
        ];

    strictEqual(exec(r!, deleteOccurrences, targets), true);
    const copyR = copyId(projR);
    const copyC = copyId(projC);
    deepStrictEqual(listedNodes(r!, trash), [copyR]);
    deepStrictEqual(listedNodes(r!, copyR), [copyC]);
    deepStrictEqual([ownerOf(r!, copyR), ownerOf(r!, copyC)], [trash, copyR]);

    history(r!).undo();
    deepStrictEqual([isPresent(r!, copyR), isPresent(r!, copyC)], [false, false]);
    deepStrictEqual(
      outlineLines(r!, id("I")).map((line) => line.node),
      [projR],
    );
    history(r!).redo();
    deepStrictEqual([isPresent(r!, copyR), isPresent(r!, copyC)], [true, true]);
    strictEqual(listedNodes(r!, trash)[0], copyR);
    deepStrictEqual(listedNodes(r!, copyR), [copyC]);
    deepStrictEqual([ownerOf(r!, copyR), ownerOf(r!, copyC)], [trash, copyR]);
  }
});

test("deleting a live search with owned children clears only its search expression and child refs while preserving checkbox, personal table view, and owned children", () => {
  const [r] = workspace([
    { name: "S", parent: "home" },
    { name: "RefTarget", parent: "home" },
  ]);
  const [S, RefTarget] = [id("S"), id("RefTarget")];
  strictEqual(exec(r!, convertToSearch, { parent: home, node: S }, { type: "empty" }, "Search"), S);
  const ownChild = exec(r!, create, S)!;
  strictEqual(exec(r!, setShowCheckbox, S, true), true);
  strictEqual(exec(r!, setViewType, S, "table", "local"), true);
  strictEqual(
    exec(
      r!,
      insertReference,
      { workspace: readDocId(r!.store.doc)!, node: RefTarget },
      { kind: "insert", parent: S },
    ) !== undefined,
    true,
  );
  deepStrictEqual(listedNodes(r!, S), [ownChild, RefTarget]);

  // Deleting S as original keeps S in home with ownChild, clears search query, removes RefTarget ref,
  // and keeps checkbox + personal Table view intact.
  strictEqual(exec(r!, deleteOccurrence, { parent: home, node: S }), true);
  strictEqual(ownerOf(r!, S), home);
  strictEqual(searchQueryAt(r!, S), undefined);
  strictEqual(effectiveShowCheckbox(r!, S), true);
  strictEqual(readNodeView(r!, S, "local").config.viewType, "table");
  deepStrictEqual(listedNodes(r!, S), [ownChild]);
  strictEqual(listedNodes(r!, trash).includes(S), false);

  // Single Undo restores search query and child ref.
  history(r!).undo();
  strictEqual(searchQueryAt(r!, S)?.type, "empty");
  deepStrictEqual(listedNodes(r!, S), [ownChild, RefTarget]);
});

test("deleteOccurrences plans top-level pruning before first write for projected [x, d, c] and search+own-child [X, S] regardless of order", () => {
  // 1. Projected template R with sibling x and parent c -> child d: deleting [x, d, c] vs [c, d, x].
  for (const order of ["x-d-c", "c-d-x"] as const) {
    const [r] = workspace([{ name: "I", parent: "home" }]);
    template(r!, "A", "R");
    const rId = id("R");
    const xId = exec(r!, create, rId)!;
    const cId = exec(r!, create, rId)!;
    const dId = exec(r!, create, cId)!;
    tag(r!, "I", ["A"]);

    const projR = at(id("I"), "R");
    const projX = { instance: id("I"), root: rId, source: xId, mode: "template" as const };
    const projC = { instance: id("I"), root: rId, source: cId, mode: "template" as const };
    const projD = { instance: id("I"), root: rId, source: dId, mode: "template" as const };
    const targets =
      order === "x-d-c"
        ? [
            { parent: projR, node: projX },
            { parent: projC, node: projD },
            { parent: projR, node: projC },
          ]
        : [
            { parent: projR, node: projC },
            { parent: projC, node: projD },
            { parent: projR, node: projX },
          ];

    strictEqual(exec(r!, deleteOccurrences, targets), true);
    const copyX = copyId(projX);
    const copyC = copyId(projC);
    const copyD = copyId(projD);
    deepStrictEqual([ownerOf(r!, copyX), ownerOf(r!, copyC), ownerOf(r!, copyD)], [trash, trash, copyC]);
    deepStrictEqual(listedNodes(r!, copyC), [copyD]);
    strictEqual(listedNodes(r!, trash).includes(copyD), false);
  }

  // 2. Live search S with owned child X: deleting [S, X] vs [X, S] both clear S and preserve X under S.
  for (const childFirst of [false, true]) {
    const [r] = workspace([{ name: "S", parent: "home" }]);
    const S = id("S");
    strictEqual(exec(r!, convertToSearch, { parent: home, node: S }, { type: "empty" }, "Search"), S);
    const X = exec(r!, create, S)!;
    const targets = childFirst
      ? [
          { parent: S, node: X },
          { parent: home, node: S },
        ]
      : [
          { parent: home, node: S },
          { parent: S, node: X },
        ];
    strictEqual(exec(r!, deleteOccurrences, targets), true);
    strictEqual(ownerOf(r!, S), home);
    strictEqual(searchQueryAt(r!, S), undefined);
    strictEqual(ownerOf(r!, X), S);
    deepStrictEqual(listedNodes(r!, S), [X]);
    strictEqual(listedNodes(r!, trash).includes(S), false);
    strictEqual(listedNodes(r!, trash).includes(X), false);
  }
});
