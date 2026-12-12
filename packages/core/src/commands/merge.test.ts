// Purpose: Guards Backspace and Delete at a line boundary: a simple line's text joins the line shown above or absorbs the line shown below with no separator, references contribute as the reference system's handlers do, a projected line materializes, refused merges write nothing, and concurrent edits stay on the node they targeted.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { effectiveHolder } from "../graph/associations.ts";
import { id, type Replica } from "../graph/graph.test-support.ts";
import { inlineNodes } from "../graph/inline.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { ownerOf, sourceRead } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import type { NodeId } from "../store/node-id.ts";
import { sync } from "../store/replicas.test-support.ts";
import { tag } from "../tags/tags.test-support.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { children, field, template } from "../projection/projection.test-support.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { at, listAll } from "../operations/materialize/materialize.test-support.ts";
import { associate, exec, named, outline, typed, untouched, writeName } from "./commands.test-support.ts";
import { mergeBackward, mergeForward } from "./merge.ts";
import { move } from "./outline.ts";
import { editText } from "./text.ts";

const home = id("home");
const trash = id("trash");
const [A, B, C, D, K, L, N, P, Q, R, S, T, X, Y] = [
  "A",
  "B",
  "C",
  "D",
  "K",
  "L",
  "N",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "X",
  "Y",
].map(id) as [
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
  NodeId,
];
const I = id("I");
const ANCHOR = "￼";

const copyOf = (r: Replica, address: NodeAddress) => resolveAddress(r, address) as NodeId;

test("SPLIT-MERGE-01: Backspace appends R's text to the line above with no separator and sends R, same id and name, to the top of Trash; Undo puts R back and Trash stops listing it; Redo trashes it again", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "Alpha" },
    { name: "R", parent: "home", text: "Omega" },
    { name: "C", parent: "home", text: "control" },
  ]);
  strictEqual(exec(r!, mergeBackward, { parent: home, node: R }, L), true);
  deepStrictEqual(
    [named(r!, L), ownerOf(r!, R), listedNodes(r!, trash)[0], named(r!, R), listedNodes(r!, home)],
    ["AlphaOmega", trash, R, "Omega", [L, C]],
  );
  history(r!).undo();
  deepStrictEqual([named(r!, L), listedNodes(r!, home), lists(r!, trash, R)], ["Alpha", [L, R, C], false]);
  history(r!).redo();
  deepStrictEqual([named(r!, L), ownerOf(r!, R)], ["AlphaOmega", trash]);
});

test("SPLIT-MERGE-02: Backspace on a first child merges into the parent line, which keeps its other children; two merges list Trash newest first and Undo and Redo move only the newest", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "Alpha" },
    { name: "R", parent: "L", text: "Omega" },
    { name: "K", parent: "L", text: "kid" },
    { name: "A", parent: "home", text: "a" },
    { name: "B", parent: "home", text: "b" },
    { name: "D", parent: "home", text: "d" },
  ]);
  exec(r!, mergeBackward, { parent: L, node: R }, L);
  deepStrictEqual([named(r!, L), listedNodes(r!, L), ownerOf(r!, R)], ["AlphaOmega", [K], trash]);
  exec(r!, mergeBackward, { parent: home, node: B }, A);
  exec(r!, mergeBackward, { parent: home, node: D }, A);
  deepStrictEqual([named(r!, A), listedNodes(r!, trash).slice(0, 2)], ["abd", [D, B]]);
  history(r!).undo();
  deepStrictEqual([listedNodes(r!, trash).slice(0, 2), lists(r!, trash, D)], [[B, R], false]);
  history(r!).redo();
  deepStrictEqual(listedNodes(r!, trash).slice(0, 2), [D, B]);
});

test("MERGE-SUBTREE-01, MERGE-TAGGED-01, FIELD-USE-MERGE-BOUNDARY-01: lines with children or tags, and field labels, are not merged either way", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "Alpha" },
    { name: "K", parent: "L" },
    { name: "R", parent: "home", text: "Omega" },
    { name: "C", parent: "R" },
    { name: "A", parent: "home", text: "a" },
    { name: "B", parent: "home", text: "b" },
    { name: "P", parent: "home" },
    { name: "F", parent: "schema", text: "Field" },
  ]);
  template(r!, "Tag");
  tag(r!, "A", ["Tag"]);
  tag(r!, "B", ["Tag"]);
  field(r!, "P", "FA", "F", "V");
  field(r!, "P", "FB", "F", "W");
  const before = untouched(r!);
  for (const result of [
    exec(r!, mergeBackward, { parent: home, node: R }, L),
    exec(r!, mergeForward, { parent: home, node: L }, R, false),
    exec(r!, mergeBackward, { parent: home, node: B }, A),
    exec(r!, mergeForward, { parent: home, node: A }, B, false),
    exec(r!, mergeBackward, { parent: P, node: id("FB") }, id("FA")),
    exec(r!, mergeForward, { parent: P, node: id("FA") }, id("FB"), false),
  ]) {
    strictEqual(result, false);
  }
  deepStrictEqual(untouched(r!), before);
});

test("FIELD-DEFINITION-NAME-MERGE-01: field definitions with tags and subtrees are not merged, and an expanded one does not absorb its branch", () => {
  const [r] = outline([
    { name: "F", parent: "schema", text: "Fone" },
    { name: "Branch", parent: "F", text: "branch" },
    { name: "Leaf", parent: "Branch", text: "leaf" },
    { name: "G", parent: "schema", text: "Gtwo" },
  ]);
  tag(r!, "F", ["fieldDefinition"]);
  tag(r!, "G", ["fieldDefinition"]);
  const schema = id("schema");
  const before = untouched(r!);
  strictEqual(exec(r!, mergeBackward, { parent: schema, node: id("G") }, id("F")), false);
  strictEqual(exec(r!, mergeForward, { parent: schema, node: id("F") }, id("G"), false), false);
  strictEqual(exec(r!, mergeForward, { parent: schema, node: id("F") }, id("Branch"), true), false);
  deepStrictEqual(untouched(r!), before);
});

/** Instance I tagged A, whose template children are named after themselves; `owned` are I's own children. */
function instance(templateChildren: string[], owned: { name: string; text: string }[] = []): Replica {
  const [r] = outline([{ name: "I", parent: "home" }, ...owned.map((each) => ({ ...each, parent: "I" }))]);
  template(r!, "A", ...templateChildren);
  tag(r!, "I", ["A"]);
  return r!;
}

test("SOURCE-FIRST-MERGE-01: Backspace into a projected line materializes it and writes the copy; Undo restores the line and the projection", () => {
  const r = instance(["Src"], [{ name: "W", text: "WFm" }]);
  children(r, "Src", "SrcKid");
  const W = id("W");
  strictEqual(exec(r, mergeBackward, { parent: I, node: W }, at(I, "Src")), true);
  const copy = copyOf(r, at(I, "Src"));
  deepStrictEqual(
    [
      named(r, copy),
      listedNodes(r, I),
      listedNodes(r, copy).length,
      sourceRead(r, copy),
      named(r, id("Src")),
      ownerOf(r, W),
    ],
    ["SrcWFm", [copy], 1, id("Src"), "Src", trash],
  );
  history(r).undo();
  deepStrictEqual([listedNodes(r, I), isProjected(resolveAddress(r, at(I, "Src"))), ownerOf(r, W)], [[W], true, I]);
});

test("SUPERTAG-MERGE-BOUNDARY-01: Backspace between two non-simple references replaces them by one new node mentioning both; Delete at the end of an expanded reference absorbs its simple first child", () => {
  const [r] = outline([
    { name: "C", parent: "home" },
    { name: "D1", parent: "C", text: "One" },
    { name: "S1", parent: "D1", text: "s1" },
    { name: "D2", parent: "C", text: "Two" },
    { name: "S2", parent: "D2", text: "s2" },
    { name: "N", parent: "home" },
  ]);
  listAll(r!, "N", "D2", "D1");
  const [D1, D2] = [id("D1"), id("D2")];
  strictEqual(exec(r!, mergeBackward, { parent: N, node: D1 }, D2), true);
  const [joined] = listedNodes(r!, N);
  deepStrictEqual(
    [
      listedNodes(r!, N).length,
      inlineNodes(r!, joined!),
      ownerOf(r!, joined!),
      named(r!, D1),
      named(r!, D2),
      ownerOf(r!, D1),
    ],
    [1, [D2, D1], N, "One", "Two", C],
  );
  history(r!).undo();
  deepStrictEqual([listedNodes(r!, N), ownerOf(r!, joined!), named(r!, joined!)], [[D2, D1], trash, ""]);
  strictEqual(exec(r!, mergeForward, { parent: N, node: D2 }, id("S2"), true), true);
  deepStrictEqual([named(r!, D2), ownerOf(r!, id("S2")), listedNodes(r!, D2)], ["Twos2", trash, []]);
});

test("intentional difference: Backspace after an expanded sibling merges into the line shown above, down its last lines (the reference system merges into the sibling itself); a line off that chain is refused", () => {
  const [r] = outline([
    { name: "P", parent: "home" },
    { name: "A", parent: "P", text: "Alpha" },
    { name: "Kid", parent: "A", text: "Kid" },
    { name: "B", parent: "P", text: "Beta" },
  ]);
  const before = untouched(r!);
  strictEqual(exec(r!, mergeBackward, { parent: P, node: B }, P), false);
  deepStrictEqual(untouched(r!), before);
  strictEqual(exec(r!, mergeBackward, { parent: P, node: B }, id("Kid")), true);
  deepStrictEqual([named(r!, id("Kid")), named(r!, A), ownerOf(r!, B)], ["KidBeta", "Alpha", trash]);
  history(r!).undo();
  strictEqual(exec(r!, mergeBackward, { parent: P, node: B }, A), true);
  deepStrictEqual([named(r!, A), listedNodes(r!, A)], ["AlphaBeta", [id("Kid")]]);
});

/** N lists X, then a reference to Y, owned by Q; Y's name is `y @T`, T owned by Y, Y's holder K for T. */
function referenced(simple: boolean): Replica {
  const [r] = outline([
    { name: "N", parent: "home" },
    { name: "X", parent: "N", text: "x" },
    { name: "Q", parent: "home" },
    { name: "Y", parent: "Q" },
    { name: "T", parent: "Y", listed: false, text: "Target" },
    { name: "K", parent: "Y", listed: false },
    ...(simple ? [] : [{ name: "Yc", parent: "Y" }]),
  ]);
  writeName(r!, "Y", ["y ", "@T"]);
  associate(r!, "Y", "T", "K");
  listAll(r!, "N", "Y");
  return r!;
}

test("intentional difference: a non-simple reference merged backward contributes a mention and keeps its inline-owned targets and holders (the reference system moves them to a line that does not mention them)", () => {
  const r = referenced(false);
  strictEqual(exec(r, mergeBackward, { parent: N, node: Y }, X), true);
  deepStrictEqual(
    [
      named(r, X),
      inlineNodes(r, X),
      ownerOf(r, T),
      effectiveHolder(r, Y, T),
      ownerOf(r, K),
      listedNodes(r, N),
      ownerOf(r, Y),
    ],
    [`x${ANCHOR}`, [Y], Y, K, Y, [X], Q],
  );
});

test("a simple reference merged backward contributes its text, its targets and holders following it, and is only unlisted", () => {
  const r = referenced(true);
  strictEqual(exec(r, mergeBackward, { parent: N, node: Y }, X), true);
  deepStrictEqual(
    [
      named(r, X),
      inlineNodes(r, X),
      ownerOf(r, T),
      effectiveHolder(r, X, T),
      ownerOf(r, K),
      listedNodes(r, N),
      ownerOf(r, Y),
    ],
    [`xy ${ANCHOR}`, [T], X, K, X, [X], Q],
  );
});

test("Delete onto a reference line below appends a mention of it, simple or not, keeping its targets and holders with it, and only unlists it", () => {
  const r = referenced(true);
  strictEqual(exec(r, mergeForward, { parent: N, node: X }, Y, false), true);
  deepStrictEqual(
    [named(r, X), inlineNodes(r, X), ownerOf(r, T), effectiveHolder(r, Y, T), listedNodes(r, N), ownerOf(r, Y)],
    [`x${ANCHOR}`, [Y], Y, K, [X], Q],
  );
});

test("Backspace into a reference line first replaces it in place by a new node mentioning it, which takes the parent's named holder and its context children; a holder owned elsewhere refuses the merge", () => {
  for (const holderOwner of ["N", "Q"]) {
    const [r] = outline([
      { name: "C", parent: "home" },
      { name: "D", parent: "C", text: "Def" },
      { name: "Dc", parent: "D" },
      { name: "N", parent: "home" },
      { name: "Q", parent: "home" },
      { name: "K", parent: holderOwner, listed: false },
      { name: "Kc", parent: "K", text: "context" },
      { name: "Y", parent: "N", listed: false, text: "y" },
    ]);
    listAll(r!, "N", "D", "Y");
    associate(r!, "N", "D", "K");
    writeName(r!, "K", ["Alias"]);
    const before = untouched(r!);
    const merged = exec(r!, mergeBackward, { parent: N, node: Y }, D);
    if (holderOwner === "Q") {
      strictEqual(merged, false);
      deepStrictEqual(untouched(r!), before);
      continue;
    }
    const [wrapper] = listedNodes(r!, N);
    deepStrictEqual(
      [
        listedNodes(r!, N).length,
        named(r!, wrapper!),
        inlineNodes(r!, wrapper!),
        effectiveHolder(r!, wrapper!, D),
        ownerOf(r!, K),
      ],
      [1, `${ANCHOR}y`, [D], K, wrapper],
    );
    deepStrictEqual(
      [listedNodes(r!, wrapper!), listedNodes(r!, K), ownerOf(r!, D), effectiveHolder(r!, N, D)],
      [[id("Kc")], [], C, undefined],
    );
  }
});

test("intentional difference: Delete at the end of an expanded line whose first child is not simple writes nothing (the reference system absorbs the next sibling, not shown below); collapsed, it absorbs the next sibling", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "Alpha" },
    { name: "K", parent: "L", text: "kid" },
    { name: "KK", parent: "K" },
    { name: "M", parent: "home", text: "m" },
  ]);
  const M = id("M");
  const before = untouched(r!);
  strictEqual(exec(r!, mergeForward, { parent: home, node: L }, M, true), false);
  strictEqual(exec(r!, mergeForward, { parent: home, node: L }, K, true), false);
  deepStrictEqual(untouched(r!), before);
  strictEqual(exec(r!, mergeForward, { parent: home, node: L }, M, false), true);
  deepStrictEqual([named(r!, L), ownerOf(r!, M), listedNodes(r!, L)], ["Alpham", trash, [K]]);
});

test("intentional difference: Backspace on a projected line directly under its instance, and Delete onto one, write nothing, not even a copy (the reference system trashes its copy and the template line shows again, so the text reads twice)", () => {
  const r = instance(["Alpha", "Beta"]);
  const before = untouched(r);
  strictEqual(exec(r, mergeBackward, { parent: I, node: at(I, "Beta") }, at(I, "Alpha")), false);
  strictEqual(exec(r, mergeBackward, { parent: I, node: at(I, "Alpha") }, I), false);
  strictEqual(exec(r, mergeForward, { parent: home, node: I }, at(I, "Alpha"), true), false);
  strictEqual(exec(r, mergeForward, { parent: I, node: at(I, "Alpha") }, at(I, "Beta"), false), false);
  deepStrictEqual(untouched(r), before);
});

test("a shared field definition a template owns is not renamed by Backspace into it under an instance: the instance does not list it, and the definition serves every instance", () => {
  const [r] = outline([
    { name: "I", parent: "home" },
    { name: "J", parent: "home" },
    { name: "tail", parent: "I", text: "tail" },
  ]);
  template(r!, "A");
  children(r!, "A", "FieldName");
  tag(r!, "FieldName", ["fieldDefinition"]);
  tag(r!, "I", ["A"]);
  tag(r!, "J", ["A"]);
  const before = untouched(r!);
  strictEqual(exec(r!, mergeBackward, { parent: I, node: id("tail") }, id("FieldName")), false);
  deepStrictEqual(untouched(r!), before);
  deepStrictEqual(
    [
      named(r!, id("FieldName")),
      outlineLines(r!, id("J")).map((line) => named(r!, storedNode(line.node))),
      listedNodes(r!, I),
      named(r!, id("tail")),
      ownerOf(r!, id("tail")),
    ],
    ["FieldName", ["FieldName"], [id("tail")], "tail", I],
  );
});

test("Delete at the end of a collapsed projected line writes nothing instead of materializing it to swallow the next local line; expanded, it still absorbs a simple first child", () => {
  const r = instance(["Src"], [{ name: "W", text: "wf" }]);
  const before = untouched(r);
  strictEqual(exec(r, mergeForward, { parent: I, node: at(I, "Src") }, id("W"), false), false);
  deepStrictEqual(untouched(r), before);
  deepStrictEqual(
    [listedNodes(r, I), isProjected(resolveAddress(r, at(I, "Src"))), named(r, id("W")), ownerOf(r, id("W"))],
    [[id("W")], true, "wf", I],
  );
  children(r, "Src", "kid");
  strictEqual(exec(r, mergeForward, { parent: I, node: at(I, "Src") }, at(I, "kid", "Src"), true), true);
  const copy = copyOf(r, at(I, "Src"));
  deepStrictEqual(
    [named(r, copy), listedNodes(r, copy), listedNodes(r, I).length, listedNodes(r, I).includes(id("W"))],
    ["Srckid", [], 2, true],
  );
});

test("intentional difference: Delete at the end of a materialized template line absorbs the line shown below it even when the copy is stored after that line (the reference system reads the parent's stored next child)", () => {
  const r = instance(["Src"], [{ name: "tail", text: "tail" }]);
  exec(r, editText, at(I, "Src"), typed("!", 3));
  const copy = copyOf(r, at(I, "Src"));
  strictEqual(exec(r, mergeForward, { parent: I, node: copy }, id("tail"), false), true);
  deepStrictEqual([named(r, copy), ownerOf(r, id("tail")), listedNodes(r, I)], ["Src!tail", trash, [copy]]);
  history(r).undo();
  deepStrictEqual([named(r, copy), ownerOf(r, id("tail")), listedNodes(r, I).length], ["Src!", I, 2]);
});

test("a projected line under a projected parent merges both ways once its root materializes", () => {
  for (const forward of [false, true]) {
    const r = instance(["R"]);
    children(r, "R", "c");
    const root = at(I, "R");
    const kid = at(I, "c", "R");
    strictEqual(
      forward
        ? exec(r, mergeForward, { parent: I, node: root }, kid, true)
        : exec(r, mergeBackward, { parent: root, node: kid }, root),
      true,
    );
    const copy = copyOf(r, root);
    deepStrictEqual([named(r, copy), listedNodes(r, copy), named(r, R)], ["Rc", [], "R"]);
  }
});

test("Backspace below an empty line deletes that line instead; an empty parent, a tuple, a field's first value, a nameless line and a system node are not merged into", () => {
  const [r] = outline([
    { name: "P", parent: "home" },
    { name: "E", parent: "P" },
    { name: "B", parent: "P", text: "b" },
    { name: "S", parent: "home", text: "s" },
    { name: "F", parent: "schema", text: "Field" },
    { name: "U", parent: "home" },
    { name: "Ukid", parent: "U" },
    { name: "Z", parent: "home", text: "z" },
  ]);
  const E = id("E");
  strictEqual(exec(r!, mergeBackward, { parent: P, node: E }, P), false);
  strictEqual(exec(r!, mergeBackward, { parent: P, node: B }, E), true);
  deepStrictEqual([ownerOf(r!, E), listedNodes(r!, P), named(r!, B)], [trash, [B], "b"]);
  const before = untouched(r!);
  strictEqual(exec(r!, mergeBackward, { parent: P, node: B }, P), false);
  strictEqual(exec(r!, mergeBackward, { parent: home, node: id("Z") }, id("U")), false);
  deepStrictEqual(untouched(r!), before);
  field(r!, "home", "FA", "F", "V1", "V2");
  listAll(r!, "home", "S");
  listAll(r!, "home", "supertag", "Z");
  const fixed = untouched(r!);
  for (const result of [
    exec(r!, mergeBackward, { parent: home, node: S }, id("FA")),
    exec(r!, mergeBackward, { parent: id("FA"), node: id("V1") }, id("FA")),
    exec(r!, mergeBackward, { parent: home, node: id("Z") }, id("supertag")),
  ]) {
    strictEqual(result, false);
  }
  deepStrictEqual(untouched(r!), fixed);
  strictEqual(exec(r!, mergeBackward, { parent: id("FA"), node: id("V2") }, id("V1")), true);
  deepStrictEqual([named(r!, id("V1")), listedNodes(r!, id("FA"))], ["V1V2", [id("V1")]]);
});

test("Backspace below a recursive template terminates: the line above is accepted, and an off-chain line is refused", () => {
  const [r] = outline([
    { name: "I", parent: "home", text: "I" },
    { name: "n", parent: "home", text: "n" },
    { name: "m", parent: "home", text: "m" },
  ]);
  template(r!, "A");
  children(r!, "A", "R");
  tag(r!, "R", ["A"]);
  tag(r!, "I", ["A"]);
  strictEqual(exec(r!, mergeBackward, { parent: home, node: id("n") }, I), true);
  deepStrictEqual([named(r!, I), ownerOf(r!, id("n"))], ["In", trash]);
  const before = untouched(r!);
  strictEqual(exec(r!, mergeBackward, { parent: home, node: id("m") }, id("schema")), false);
  deepStrictEqual(untouched(r!), before);
});

test("Delete at the end of Home does not absorb Trash, Schema or Library: the root never removes its special nodes", () => {
  const [r] = outline([{ name: "X", parent: "home" }]);
  const before = untouched(r!);
  strictEqual(exec(r!, mergeForward, { parent: id("root"), node: home }, trash, false), false);
  strictEqual(exec(r!, mergeBackward, { parent: id("root"), node: trash }, home), false);
  strictEqual(exec(r!, mergeForward, { parent: id("root"), node: id("schema") }, id("library"), false), false);
  strictEqual(exec(r!, mergeBackward, { parent: id("root"), node: id("library") }, id("schema")), false);
  deepStrictEqual(untouched(r!), before);
  deepStrictEqual(
    [named(r!, home), listedNodes(r!, id("root"))],
    ["Workspace", [home, trash, id("schema"), id("library")]],
  );
});

test("Backspace onto an empty field line a template slot shows but the parent does not list writes nothing, not even a copy", () => {
  const [r] = outline([
    { name: "I", parent: "home" },
    { name: "D", parent: "schema" },
  ]);
  template(r!, "A");
  children(r!, "A", "R");
  template(r!, "T");
  field(r!, "T", "F", "D");
  listAll(r!, "F", "emptyValue");
  tag(r!, "R", ["T"]);
  children(r!, "R", "n");
  tag(r!, "I", ["A"]);
  const root = at(I, "R");
  const before = untouched(r!);
  strictEqual(exec(r!, mergeBackward, { parent: root, node: at(I, "n", "R") }, outlineLines(r!, root)[0]!.node), false);
  deepStrictEqual(untouched(r!), before);
});

for (const peers of [
  [1n, 2n],
  [2n, 1n],
]) {
  test(`concurrency (peers ${peers.join(", ")}): an edit of a merged line lands on it in Trash, and a merge racing a move keeps the moved listing, so the text reads twice`, () => {
    for (const race of ["edit", "move"] as const) {
      const [a, b] = outline(
        [
          { name: "L", parent: "home", text: "Alpha" },
          { name: "R", parent: "home", text: "Omega" },
          { name: "Q", parent: "home", text: "q" },
        ],
        peers,
      );
      if (race === "edit") {
        exec(b!, editText, R, typed("!", 5));
      } else {
        exec(b!, move, { parent: home, node: R }, Q);
      }
      exec(a!, mergeBackward, { parent: home, node: R }, L);
      sync(a!, b!);
      for (const r of [a!, b!]) {
        deepStrictEqual(
          [named(r, L), race === "edit" ? [ownerOf(r, R), named(r, R)] : lists(r, Q, R)],
          ["AlphaOmega", race === "edit" ? [trash, "Omega!"] : true],
        );
      }
    }
  });
}
