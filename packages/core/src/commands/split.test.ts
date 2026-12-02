// Purpose: Guards Enter in a line's name: a split keeps n with the left part and places a plain right half by the caller's expansion, moving only the holders and inline ownership n no longer needs; Enter at an edge creates an empty line; template-slot lines and single-mention halves follow the reference system; refused requests write nothing; concurrent edits stay where they landed.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { effectiveHolder } from "../graph/associations.ts";
import { nameOf } from "../graph/content.ts";
import { command, id, type Replica } from "../graph/graph.test-support.ts";
import { inlineNodes } from "../graph/inline.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { ownerOf, sourceRead } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import { support } from "../store/facts.ts";
import type { NodeId } from "../store/node-id.ts";
import { sync } from "../store/replicas.test-support.ts";
import { nameText, runs } from "../store/text.ts";
import { tag } from "../tags/tags.test-support.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { outlineLines } from "../projection/outline.ts";
import { children, field, nameAs, template } from "../projection/projection.test-support.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt, rawTagValuesAt } from "../projection/tag-reads.ts";
import { at, listAll } from "../operations/materialize/materialize.test-support.ts";
import { J, associate, exec, named, outline, typed, untouched, writeName } from "./commands.test-support.ts";
import { deleteOccurrence } from "./delete.ts";
import { enter } from "./split.ts";
import { editText } from "./text.ts";

const home = id("home");
const trash = id("trash");
const L = id("L");
const K = id("K");
const C = id("C");
const H = id("H");
const T = id("T");
const I = id("I");

const caret = (index: number) => ({ start: index, end: index });

test("SPLIT-MERGE-01, SPLIT-RANGE-01: n keeps its identity with the left part, r follows it with the right part and the selection is dropped; an outside mention still names n; Undo sends r nameless to the top of Trash and Redo brings back the same r, which Trash keeps listing", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "AlphaMIDDLEOmega" },
    { name: "W", parent: "home" },
    { name: "C", parent: "home", text: "control" },
  ]);
  writeName(r!, "W", ["Watch ", "@L"]);
  const right = exec(r!, enter, { parent: home, node: L }, { start: 5, end: 11 }, false)!;
  deepStrictEqual(
    [named(r!, L), named(r!, right), listedNodes(r!, home), ownerOf(r!, right), inlineNodes(r!, id("W"))],
    ["Alpha", "Omega", [L, right, id("W"), C], home, [L]],
  );
  history(r!).undo();
  deepStrictEqual(
    [named(r!, L), named(r!, right), ownerOf(r!, right), listedNodes(r!, trash)[0], listedNodes(r!, home)],
    ["AlphaMIDDLEOmega", "", trash, right, [L, id("W"), C]],
  );
  history(r!).redo();
  deepStrictEqual(
    [named(r!, L), named(r!, right), ownerOf(r!, right), listedNodes(r!, home), lists(r!, trash, right)],
    ["Alpha", "Omega", home, [L, right, id("W"), C], true],
  );
  history(r!).undo();
  const atCaret = exec(r!, enter, { parent: home, node: L }, caret(5), false)!;
  deepStrictEqual([named(r!, L), named(r!, atCaret)], ["Alpha", "MIDDLEOmega"]);
});

test("SPLIT-MERGE-02: expanded, r is n's first child, owned by n; collapsed, r follows n in its parent and n keeps its child", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "AlphaOmega" },
    { name: "K", parent: "L", text: "kid" },
    { name: "C", parent: "home" },
  ]);
  const first = exec(r!, enter, { parent: home, node: L }, caret(5), true)!;
  deepStrictEqual([listedNodes(r!, L), ownerOf(r!, first), listedNodes(r!, home)], [[first, K], L, [L, C]]);
  history(r!).undo();
  const after = exec(r!, enter, { parent: home, node: L }, caret(5), false)!;
  deepStrictEqual(
    [listedNodes(r!, home), listedNodes(r!, L), listedNodes(r!, after), named(r!, after)],
    [[L, after, C], [K], [], "Omega"],
  );
});

/** H names `parts`; T, "Target", is owned by `owner`, Q by default; H's holder K for T is named "Alias". */
function hosted(parts: string[], owner = "Q"): Replica {
  const [r] = outline([
    { name: "H", parent: "home" },
    { name: "Q", parent: "home" },
    { name: "T", parent: owner, listed: owner !== "H", text: "Target" },
    { name: "K", parent: "H", listed: false },
  ]);
  writeName(r!, "H", parts);
  associate(r!, "H", "T", "K");
  nameAs(r!, "K", "Alias");
  return r!;
}

test("SPLIT-INLINE-01: before the mention, r takes it with the same holder, now owned by r, and a target H owns inline; after it, nothing moves; Undo returns the holder to H", () => {
  const r = hosted(["Watch ", "@T", " tail"], "H");
  const right = exec(r, enter, { parent: home, node: H }, caret(6), false)!;
  deepStrictEqual(
    [
      named(r, H),
      inlineNodes(r, right),
      effectiveHolder(r, right, T),
      ownerOf(r, K),
      effectiveHolder(r, H, T),
      ownerOf(r, T),
    ],
    ["Watch ", [T], K, right, undefined, right],
  );
  history(r).undo();
  deepStrictEqual([effectiveHolder(r, H, T), ownerOf(r, K), ownerOf(r, T)], [K, H, H]);
  const tail = exec(r, enter, { parent: home, node: H }, caret(7), false)!;
  deepStrictEqual([named(r, tail), inlineNodes(r, H), effectiveHolder(r, H, T), ownerOf(r, T)], [" tail", [T], K, H]);
});

test("intentional difference: a split keeps the holder and the inline ownership with n while n's kept part still mentions the target (the reference system moves both to r)", () => {
  const r = hosted(["@T", " x ", "@T", " y"], "H");
  const right = exec(r, enter, { parent: home, node: H }, caret(4), false)!;
  deepStrictEqual(
    [inlineNodes(r, H), inlineNodes(r, right), effectiveHolder(r, H, T), effectiveHolder(r, right, T), ownerOf(r, T)],
    [[T], [T], K, undefined, H],
  );
});

test("TAGGED-SPLIT-MOVE-INTENT-01: a tagged n keeps its tags and children, r is plain, and one Undo restores the text and order", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "AlphaOmega" },
    { name: "K", parent: "L" },
    { name: "C", parent: "home" },
  ]);
  template(r!, "A");
  tag(r!, "L", ["A"]);
  const right = exec(r!, enter, { parent: home, node: L }, caret(5), false)!;
  deepStrictEqual(
    [
      rawTagValuesAt(r!, L),
      listedNodes(r!, L),
      rawTagValuesAt(r!, right),
      listedNodes(r!, right),
      listedNodes(r!, home),
    ],
    [[id("A")], [K], [], [], [L, right, C]],
  );
  history(r!).undo();
  deepStrictEqual([named(r!, L), listedNodes(r!, home)], ["AlphaOmega", [L, C]]);
});

test("SUPERTAG-TITLE-SPLIT-01: a definition split through an expanded reference keeps its role and gets r as its first child; its referrer is unchanged; Trash keeps listing r after Redo; a collapsed reference line does not split", () => {
  const [r] = outline([
    { name: "C", parent: "home" },
    { name: "D", parent: "C", text: "Self definition" },
    { name: "S", parent: "D" },
    { name: "O", parent: "home" },
  ]);
  tag(r!, "D", ["supertag"]);
  listAll(r!, "O", "D");
  const before = untouched(r!);
  strictEqual(exec(r!, enter, { parent: id("O"), node: id("D") }, caret(5), false), undefined);
  deepStrictEqual(untouched(r!), before);
  const right = exec(r!, enter, { parent: id("O"), node: id("D") }, caret(5), true)!;
  deepStrictEqual(
    [
      named(r!, id("D")),
      listedNodes(r!, id("D")),
      ownerOf(r!, right),
      listedNodes(r!, id("O")),
      isSupertagAt(r!, id("D")),
    ],
    ["Self ", [right, id("S")], id("D"), [id("D")], true],
  );
  history(r!).undo();
  history(r!).redo();
  deepStrictEqual([listedNodes(r!, id("D")), lists(r!, trash, right)], [[right, id("S")], true]);
});

test("FIELD-DEFINITION-NAME-SPLIT-01: a field definition in Schema keeps its role; r is a plain Schema sibling after it", () => {
  const [r] = outline([{ name: "F", parent: "schema", text: "Left Right" }]);
  tag(r!, "F", ["fieldDefinition"]);
  const right = exec(r!, enter, { parent: id("schema"), node: id("F") }, caret(5), false)!;
  const schema = listedNodes(r!, id("schema"));
  deepStrictEqual(
    [
      schema.slice(schema.indexOf(id("F"))),
      isFieldDefinitionAt(r!, id("F")),
      rawTagValuesAt(r!, right),
      named(r!, right),
    ],
    [[id("F"), right], true, [], "Right"],
  );
});

test("SPLIT-EDGES-01: Enter at the start creates an empty node before n; at the end, n's first child when expanded with children, else after n; n is not written", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "AlphaOmega" },
    { name: "K", parent: "L" },
    { name: "C", parent: "home" },
  ]);
  template(r!, "A");
  tag(r!, "L", ["A"]);
  const above = exec(r!, enter, { parent: home, node: L }, caret(0), true)!;
  deepStrictEqual([listedNodes(r!, home), named(r!, L), named(r!, above)], [[above, L, C], "AlphaOmega", ""]);
  const first = exec(r!, enter, { parent: home, node: L }, caret(10), true)!;
  deepStrictEqual([listedNodes(r!, L), ownerOf(r!, first)], [[first, K], L]);
  const below = exec(r!, enter, { parent: home, node: L }, { start: 7, end: 10 }, false)!;
  deepStrictEqual(
    [listedNodes(r!, home), named(r!, L), rawTagValuesAt(r!, L)],
    [[above, L, below, C], "AlphaOmega", [id("A")]],
  );
});

test("FIELD-USE-SPLIT-EDGES-01, FIELD-USE-SPLIT-SELECTION-01: a field's label creates before or after the tuple, never a value, and does not split", () => {
  const [r] = outline([
    { name: "P", parent: "home" },
    { name: "D", parent: "schema", text: "Field label" },
  ]);
  field(r!, "P", "FA", "D", "V");
  const P = id("P");
  const FA = id("FA");
  const before = exec(r!, enter, { parent: P, node: FA }, caret(0), true)!;
  const after = exec(r!, enter, { parent: P, node: FA }, caret(11), true)!;
  deepStrictEqual([listedNodes(r!, P), listedNodes(r!, FA)], [[before, FA, after], [id("V")]]);
  const unchanged = untouched(r!);
  strictEqual(exec(r!, enter, { parent: P, node: FA }, { start: 6, end: 9 }, true), undefined);
  deepStrictEqual(untouched(r!), unchanged);
});

/** Instance I tagged A, whose template lines are `AlphaOmega`, owning `KidTail`, and the childless `Beta`. */
function instance(): Replica {
  const [r] = outline([{ name: "I", parent: "home" }]);
  template(r!, "A", "AlphaOmega", "Beta");
  children(r!, "AlphaOmega", "KidTail");
  tag(r!, "I", ["A"]);
  return r!;
}

const alpha = at(I, "AlphaOmega");
const beta = at(I, "Beta");
const copyOf = (r: Replica, address: NodeAddress) => resolveAddress(r, address) as NodeId;

test("SOURCE-FIRST-ENTER-01: Enter at the end of a template line with children materializes it and creates its copy's first child; without children nothing is written", () => {
  const r = instance();
  const unchanged = untouched(r);
  strictEqual(exec(r, enter, { parent: I, node: beta }, caret(4), false), undefined);
  deepStrictEqual(untouched(r), unchanged);
  const created = exec(r, enter, { parent: I, node: alpha }, caret(10), false)!;
  const copy = copyOf(r, alpha);
  deepStrictEqual(
    [listedNodes(r, I), listedNodes(r, copy)[0], ownerOf(r, created), listedNodes(r, copy).length],
    [[copy], created, copy, 2],
  );
});

test("Enter at the start of a template line creates the last child of the line above, or before the line at the top of the listing when it is first; neither line is written", () => {
  const r = instance();
  const top = exec(r, enter, { parent: I, node: alpha }, caret(0), false)!;
  deepStrictEqual([listedNodes(r, I), isProjected(resolveAddress(r, alpha))], [[top], true]);
  const created = exec(r, enter, { parent: I, node: beta }, caret(0), false)!;
  const copy = copyOf(r, alpha);
  deepStrictEqual(
    [listedNodes(r, copy).at(-1), ownerOf(r, copy), isProjected(resolveAddress(r, beta))],
    [created, I, true],
  );
});

test("intentional difference, SOURCE-ORDER-HISTORY-01: splitting a collapsed template line directly under its instance stores r right after the copy (the reference system stores r before the copy)", () => {
  const r = instance();
  const right = exec(r, enter, { parent: I, node: alpha }, caret(5), false)!;
  const copy = copyOf(r, alpha);
  deepStrictEqual(
    [
      listedNodes(r, I),
      named(r, copy),
      named(r, right),
      sourceRead(r, copy),
      sourceRead(r, right),
      listedNodes(r, copy).length,
    ],
    [[copy, right], "Alpha", "Omega", id("AlphaOmega"), undefined, 1],
  );
});

test("a split of an expanded template line puts r first under its copy; a nested template line's r follows its copy inside the parent's copy", () => {
  const r = instance();
  const first = exec(r, enter, { parent: I, node: alpha }, caret(5), true)!;
  const copy = copyOf(r, alpha);
  deepStrictEqual(listedNodes(r, copy)[0], first);
  history(r).undo();
  const kid = at(I, "KidTail", "AlphaOmega");
  const right = exec(r, enter, { parent: alpha, node: kid }, caret(3), false)!;
  const parent = copyOf(r, alpha);
  deepStrictEqual([listedNodes(r, parent), named(r, right)], [[copyOf(r, kid), right], "Tail"]);
});

test("settled from the source: a mark spanning the caret covers both halves, and Enter inside a field value makes the next value", () => {
  const [r] = outline([
    { name: "L", parent: "home" },
    { name: "P", parent: "home" },
    { name: "D", parent: "schema", text: "Field" },
  ]);
  command(r!, [], (cmd) => {
    nameText(r!.store, L).insert(0, "AlphaOmega");
    nameText(r!.store, L).mark({ start: 3, end: 7 }, "bold", true);
    support.write(r!.store, L, cmd);
  });
  const right = exec(r!, enter, { parent: home, node: L }, caret(5), false)!;
  deepStrictEqual(
    [runs(nameOf(r!, L)), runs(nameOf(r!, right))],
    [
      [{ text: "Alp" }, { text: "ha", bold: true }],
      [{ text: "Om", bold: true }, { text: "ega" }],
    ],
  );
  field(r!, "P", "FA", "D", "V");
  nameAs(r!, "V", "AlphaOmega");
  const next = exec(r!, enter, { parent: id("FA"), node: id("V") }, caret(5), false)!;
  deepStrictEqual([listedNodes(r!, id("FA")), ownerOf(r!, next)], [[id("V"), next], id("FA")]);
});

test("a half whose whole name is one mention becomes a reference to its target in its place, the half going to the top of Trash with its holder moving to the parent; nothing when the parent already lists the target", () => {
  const r = hosted(["x ", "@T"]);
  const result = exec(r, enter, { parent: home, node: H }, caret(2), false)!;
  const half = listedNodes(r, trash)[0]!;
  deepStrictEqual(
    [result, listedNodes(r, home).slice(0, 2), named(r, H), inlineNodes(r, half), effectiveHolder(r, home, T)],
    [T, [H, T], "x ", [T], K],
  );
  history(r).undo();
  const left = hosted(["@T", " y"]);
  const right = exec(left, enter, { parent: home, node: H }, caret(1), false)!;
  deepStrictEqual(
    [listedNodes(left, home).slice(0, 2), ownerOf(left, H), named(left, right), effectiveHolder(left, home, T)],
    [[T, right], trash, " y", K],
  );
  const listed = hosted(["x ", "@T"]);
  listAll(listed, "home", "T");
  const kept = exec(listed, enter, { parent: home, node: H }, caret(2), false)!;
  deepStrictEqual([named(listed, kept), ownerOf(listed, kept)], ["￼", home]);
});

test("a shared field definition a template owns does not split collapsed under its instance: the line is a reference there, and the definition serves every instance", () => {
  const [r] = outline([
    { name: "I", parent: "home" },
    { name: "J", parent: "home" },
  ]);
  template(r!, "A");
  children(r!, "A", "FieldName");
  tag(r!, "FieldName", ["fieldDefinition"]);
  tag(r!, "I", ["A"]);
  tag(r!, "J", ["A"]);
  const before = untouched(r!);
  strictEqual(exec(r!, enter, { parent: I, node: id("FieldName") }, caret(5), false), undefined);
  deepStrictEqual(untouched(r!), before);
  deepStrictEqual(
    [named(r!, id("FieldName")), outlineLines(r!, J).map((line) => named(r!, storedNode(line.node)))],
    ["FieldName", ["FieldName"]],
  );
  // Expanded, the line is the shared definition itself, as the reference system splits a definition
  // through an expanded reference; the write reaches every instance.
  const right = exec(r!, enter, { parent: I, node: id("FieldName") }, caret(5), true)!;
  deepStrictEqual(
    [named(r!, id("FieldName")), named(r!, right), ownerOf(r!, right)],
    ["Field", "Name", id("FieldName")],
  );
});

test("Enter at the start of a field definition line shown from a template slot creates the last child of the line above, not a sibling of the definition", () => {
  const [r] = outline([{ name: "I", parent: "home" }]);
  template(r!, "A");
  children(r!, "A", "Prev", "FieldName");
  tag(r!, "FieldName", ["fieldDefinition"]);
  tag(r!, "I", ["A"]);
  const created = exec(r!, enter, { parent: I, node: id("FieldName") }, caret(0), false)!;
  const above = copyOf(r!, at(I, "Prev"));
  deepStrictEqual([ownerOf(r!, created), listedNodes(r!, above).at(-1), listedNodes(r!, I)], [above, created, [above]]);
});

test("a split trims trailing tab, CR and LF from each half, as the reference system's name sanitizer does", () => {
  const [r] = outline([
    { name: "L", parent: "home", text: "a\tb" },
    { name: "M", parent: "home", text: "a\r\nb" },
    { name: "N", parent: "home", text: "ab\t" },
  ]);
  const left = exec(r!, enter, { parent: home, node: id("L") }, caret(2), false)!;
  const crlf = exec(r!, enter, { parent: home, node: id("M") }, caret(3), false)!;
  const right = exec(r!, enter, { parent: home, node: id("N") }, caret(1), false)!;
  deepStrictEqual(
    [named(r!, id("L")), named(r!, left), named(r!, id("M")), named(r!, crlf), named(r!, id("N")), named(r!, right)],
    ["a", "b", "a", "b", "a", "b"],
  );
});

test("intentional difference: a split that leaves a materialized copy as one mention keeps the copy, so the template line does not show again and the text does not read twice (the reference system replaces the copy and duplicates the text)", () => {
  const [r] = outline([
    { name: "I", parent: "home" },
    { name: "T", parent: "home", text: "Target" },
  ]);
  template(r!, "A", "Src");
  writeName(r!, "Src", ["@T", " tail"]);
  tag(r!, "I", ["A"]);
  const right = exec(r!, enter, { parent: I, node: at(I, "Src") }, caret(1), false)!;
  const copy = copyOf(r!, at(I, "Src"));
  deepStrictEqual(
    [
      inlineNodes(r!, copy),
      listedNodes(r!, I),
      lists(r!, I, T),
      ownerOf(r!, T),
      isProjected(resolveAddress(r!, at(I, "Src"))),
    ],
    [[T], [copy, right], false, home, false],
  );
});

test("refused splits write nothing and push no step: a child of the root, a system node, a template line with no children at its end", () => {
  const r = instance();
  listAll(r, "home", "supertag");
  const before = untouched(r);
  strictEqual(exec(r, enter, { parent: id("root"), node: home }, caret(2), false), undefined);
  strictEqual(exec(r, enter, { parent: home, node: id("supertag") }, caret(3), true), undefined);
  strictEqual(exec(r, enter, { parent: I, node: beta }, caret(4), true), undefined);
  deepStrictEqual(untouched(r), before);
});

for (const peers of [
  [1n, 2n],
  [2n, 1n],
]) {
  test(`concurrency (peers ${peers.join(", ")}): text another replica inserts inside the moved part stays in n`, () => {
    const [a, b] = outline([{ name: "L", parent: "home", text: "AlphaOmega" }], peers);
    sync(a!, b!);
    exec(b!, editText, L, typed("X", 7));
    const right = exec(a!, enter, { parent: home, node: L }, caret(5), false)!;
    sync(a!, b!);
    for (const r of [a!, b!]) {
      deepStrictEqual([named(r, L), named(r, right)], ["AlphaX", "Omega"]);
    }
  });

  test(`concurrency (peers ${peers.join(", ")}): a split racing a delete of n still creates r, beside n's old place or under n in Trash`, () => {
    for (const expanded of [false, true]) {
      const [a, b] = outline(
        [
          { name: "L", parent: "home", text: "AlphaOmega" },
          { name: "C", parent: "home" },
        ],
        peers,
      );
      sync(a!, b!);
      exec(b!, deleteOccurrence, { parent: home, node: L });
      const right = exec(a!, enter, { parent: home, node: L }, caret(5), expanded)!;
      sync(a!, b!);
      for (const r of [a!, b!]) {
        deepStrictEqual(
          [ownerOf(r, L), named(r, right), expanded ? ownerOf(r, right) : listedNodes(r, home)],
          [trash, "Omega", expanded ? L : [right, C]],
        );
      }
    }
  });
}
