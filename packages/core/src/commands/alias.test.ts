// Purpose: Guards Set alias and Remove alias: offering and no-ops write nothing, an existing holder is renamed where it is, a projected host transfers an external holder that Undo gives back, and Remove alias acts in one command on every observed holder, with the alias corrections marked.

import { deepStrictEqual, notStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { candidateHolders, effectiveHolder, effectivePair } from "../graph/associations.ts";
import { child, command, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { kindRead } from "../graph/document-type.ts";
import { ownerOf } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import type { NodeId } from "../store/node-id.ts";
import { sync } from "../store/replicas.test-support.ts";
import { tag } from "../tags/tags.test-support.ts";
import { nameAs, template } from "../projection/projection.test-support.ts";
import { at, copyIn, listAll, mention } from "../operations/materialize/materialize.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { removeAlias, setAlias } from "./alias.ts";
import { associate, exec, named, version } from "./commands.test-support.ts";
import { deleteFromOwner } from "./delete.ts";
import { editText } from "./text.ts";

const H = id("H");
const J = id("J");
const S = id("S");
const K = id("K");
const I = id("I");
const R = id("R");
const trash = id("trash");
const home = id("home");

const holder = (r: Replica, host = H) => effectiveHolder(r, host, S);

/** H mentions S, which Home owns; H's holder K for S is named "alias" when `named`. */
function mentioned(alias = "alias", peers?: bigint[]): Replica[] {
  const rs = workspace(
    [
      { name: "H", parent: "home" },
      { name: "S", parent: "home" },
      { name: "K", parent: "H", listed: false },
    ],
    peers,
  );
  const r = rs[0]!;
  mention(r, "H", "S");
  associate(r, "H", "S", "K");
  if (alias !== "") {
    nameAs(r, "K", alias);
  }
  for (const other of rs.slice(1)) {
    sync(r, other);
  }
  return rs;
}

/** Instance I tagged A; A's template child R lists S, which Home owns, and associates it with K, which Home owns too. */
function external(): Replica {
  const [r] = workspace([
    { name: "I", parent: "home" },
    { name: "S", parent: "home" },
    { name: "K", parent: "home", listed: false },
  ]);
  template(r!, "A", "R");
  tag(r!, "I", ["A"]);
  listAll(r!, "R", "S");
  associate(r!, "R", "S", "K");
  nameAs(r!, "K", "alias");
  return r!;
}

test("SEARCH-INLINE-ALIAS-01: Set alias renames the host's existing holder in place, and another host mentioning the same subject gets its own", () => {
  const [r] = mentioned("");
  command(r!, [child("J", "home")]);
  mention(r!, "J", "S");
  strictEqual(exec(r!, setAlias, H, S, "label"), true);
  deepStrictEqual([holder(r!), named(r!, K), ownerOf(r!, K), named(r!, S)], [K, "label", H, ""]);

  exec(r!, setAlias, J, S, "other");
  const own = holder(r!, J)!;
  notStrictEqual(own, K);
  deepStrictEqual(
    [named(r!, own), ownerOf(r!, own), kindRead(r!, own), lists(r!, J, own)],
    ["other", J, "associatedData", false],
  );
});

test("a first Set alias creates a holder owned by the host and unlisted, which Undo sends to Trash with the pair gone", () => {
  const [r] = workspace([
    { name: "H", parent: "home" },
    { name: "S", parent: "home" },
  ]);
  listAll(r!, "H", "S");
  exec(r!, setAlias, H, S, "label");
  const created = holder(r!)!;
  deepStrictEqual([named(r!, created), ownerOf(r!, created), listedNodes(r!, H)], ["label", H, [S]]);
  history(r!).undo();
  deepStrictEqual([holder(r!), ownerOf(r!, created), listedNodes(r!, trash)[0]], [undefined, trash, created]);
});

test("Set alias stores text equal to the subject's name as its first 12 characters and an ellipsis, and the same text again writes nothing", () => {
  const [r] = mentioned();
  nameAs(r!, "S", "Query alias target");
  exec(r!, setAlias, H, S, "Query alias target");
  strictEqual(named(r!, K), "Query alias …");
  const before = version(r!);
  strictEqual(exec(r!, setAlias, H, S, "Query alias target"), false);
  deepStrictEqual(version(r!), before);
});

test("Set alias renames a holder deleted to Trash where it is, neither re-owning it nor taking it out of Trash", () => {
  const [r] = mentioned();
  exec(r!, deleteFromOwner, K);
  exec(r!, setAlias, H, S, "renamed");
  deepStrictEqual([named(r!, K), ownerOf(r!, K), listedNodes(r!, trash)[0], holder(r!)], ["renamed", trash, K, K]);
});

test("FIELD-USE-TITLE-ALIAS-01: no Set alias where the subject is the host's own original, or for a tuple whose title mentions it; a reference value of a tuple has one", () => {
  const [r] = workspace([
    { name: "H", parent: "home" },
    { name: "O", parent: "H" },
    { name: "S", parent: "home" },
    { name: "F", parent: "home" },
  ]);
  command(r!, [child("T", "home", { kind: "tuple", tupleDefinitionId: id("F") })]);
  mention(r!, "T", "S");
  const before = version(r!);
  strictEqual(exec(r!, setAlias, H, id("O"), "label"), false);
  strictEqual(exec(r!, setAlias, id("T"), S, "label"), false);
  deepStrictEqual(version(r!), before);

  listAll(r!, "T", "S");
  strictEqual(exec(r!, setAlias, id("T"), S, "label"), true);
});

test("A10: Set alias on a projected host transfers the template's external holder to the copy and renames it; Undo restores both pairs and the name", () => {
  const r = external();
  const copy = copyIn("R", "R");
  exec(r, setAlias, at(I, "R"), S, "renamed");
  deepStrictEqual(
    [effectiveHolder(r, copy, S), effectiveHolder(r, R, S), ownerOf(r, K), named(r, K)],
    [K, undefined, copy, "renamed"],
  );
  history(r).undo();
  deepStrictEqual(
    [effectiveHolder(r, R, S), effectivePair(r, K), ownerOf(r, K), named(r, K)],
    [K, { host: R, subject: S }, home, "alias"],
  );
});

test("Set alias on a projected host for a projected subject associates the subject's copy, not its template source", () => {
  const [r] = workspace([{ name: "I", parent: "home" }]);
  template(r!, "A", "R");
  command(r!, [child("c", "R")]);
  mention(r!, "R", "c");
  tag(r!, "I", ["A"]);
  exec(r!, setAlias, at(I, "R"), at(I, "c", "R"), "label");
  const [copy, subjectCopy] = [copyIn("R", "R"), copyIn("c", "R")];
  strictEqual(named(r!, effectiveHolder(r!, copy, subjectCopy)!), "label");
  deepStrictEqual([effectiveHolder(r!, copy, id("c")), effectiveHolder(r!, R, id("c"))], [undefined, undefined]);
});

test("no-ops write nothing and copy nothing: Set alias to the current text, a refused Set alias on a projected host, Remove alias with no holder", () => {
  const [r] = mentioned();
  const before = version(r!);
  strictEqual(exec(r!, setAlias, H, S, "alias"), false);
  deepStrictEqual(version(r!), before);

  const p = external();
  const untouched = version(p);
  strictEqual(exec(p, setAlias, at(I, "R"), home, "label"), false);
  strictEqual(exec(p, setAlias, at(I, "R"), S, "alias"), false);
  deepStrictEqual(version(p), untouched);

  const [q] = workspace([
    { name: "H", parent: "home" },
    { name: "S", parent: "home" },
  ]);
  mention(q!, "H", "S");
  const bare = version(q!);
  strictEqual(exec(q!, removeAlias, H, S), false);
  strictEqual(exec(q!, setAlias, H, S, ""), false);
  deepStrictEqual(version(q!), bare);
});

test("intentional difference: an empty Set alias is Remove alias, where the reference system leaves an unnamed holder associated", () => {
  const [r] = mentioned();
  strictEqual(exec(r!, setAlias, H, S, ""), true);
  deepStrictEqual([holder(r!), named(r!, K), ownerOf(r!, K), listedNodes(r!, trash)[0]], [undefined, "", trash, K]);
});

test("Remove alias clears the name of a holder with more content and keeps it associated", () => {
  const [r] = mentioned();
  command(r!, [child("C", "K")]);
  strictEqual(exec(r!, removeAlias, H, S), true);
  deepStrictEqual([holder(r!), named(r!, K), ownerOf(r!, K)], [K, "", H]);
  strictEqual(exec(r!, removeAlias, H, S), false);
});

test("intentional difference: Remove alias on a projected host transfers the external holder, clears it and dissociates it in one command, where the reference system needs two", () => {
  const r = external();
  const copy = copyIn("R", "R");
  strictEqual(exec(r, removeAlias, at(I, "R"), S), true);
  deepStrictEqual(
    [effectiveHolder(r, copy, S), effectiveHolder(r, R, S), named(r, K), ownerOf(r, K), listedNodes(r, trash)[0]],
    [undefined, undefined, "", trash, K],
  );
  history(r).undo();
  deepStrictEqual([effectiveHolder(r, R, S), named(r, K), ownerOf(r, K)], [K, "alias", home]);
});

test("intentional difference: Remove alias dissociates a host-owned holder that Trash already lists after a Redo, where the reference system keeps the pair", () => {
  const [r] = workspace([
    { name: "H", parent: "home" },
    { name: "S", parent: "home" },
  ]);
  mention(r!, "H", "S");
  exec(r!, setAlias, H, S, "label");
  const created = holder(r!)!;
  history(r!).undo();
  history(r!).redo();
  deepStrictEqual([ownerOf(r!, created), lists(r!, trash, created), holder(r!)], [H, true, created]);
  exec(r!, removeAlias, H, S);
  deepStrictEqual([holder(r!), ownerOf(r!, created), listedNodes(r!, trash)[0]], [undefined, trash, created]);
});

/** Replicas a and b each Set alias first on (H, S), unseen by the other: two holders, one effective. */
function concurrentFirst(): [Replica, Replica, NodeId[]] {
  const [a, b] = workspace(
    [
      { name: "H", parent: "home" },
      { name: "S", parent: "home" },
    ],
    [1n, 2n],
  ) as [Replica, Replica];
  mention(a, "H", "S");
  sync(a, b);
  exec(a, setAlias, H, S, "A");
  exec(b, setAlias, H, S, "B");
  sync(a, b);
  return [a, b, candidateHolders(a, H, S)];
}

test("A12: Remove alias acts on every observed holder of the pair, so a concurrent first alias cannot show once the effective one is removed", () => {
  const [a, b, holders] = concurrentFirst();
  strictEqual(holders.length, 2);
  exec(a, removeAlias, H, S);
  sync(a, b);
  for (const r of [a, b]) {
    deepStrictEqual(
      [holder(r), candidateHolders(r, H, S), holders.map((each) => named(r, each))],
      [undefined, [], ["", ""]],
    );
  }
});

test("A12: an alias set concurrently with a Remove alias that did not observe it becomes the next holder", () => {
  const [a, b] = workspace(
    [
      { name: "H", parent: "home" },
      { name: "S", parent: "home" },
    ],
    [1n, 2n],
  ) as [Replica, Replica];
  mention(a, "H", "S");
  sync(a, b);
  exec(a, setAlias, H, S, "A");
  exec(b, setAlias, H, S, "B");
  exec(a, removeAlias, H, S);
  sync(a, b);
  for (const r of [a, b]) {
    deepStrictEqual([named(r, holder(r)!), candidateHolders(r, H, S).length], ["B", 1]);
  }
});

test("A12: a holder serving two pairs loses the alias of the removed pair only, and its other pair becomes effective", () => {
  const [r] = mentioned();
  command(r!, [child("H2", "home")]);
  mention(r!, "H2", "S");
  associate(r!, "H2", "S", "K");
  strictEqual(effectivePair(r!, K)?.host, H);
  exec(r!, removeAlias, H, S);
  deepStrictEqual([holder(r!), effectivePair(r!, K), named(r!, K)], [undefined, { host: id("H2"), subject: S }, ""]);
});

test("A12: direct access is never redirected: editing a holder that is not effective edits that holder", () => {
  const [a, , holders] = concurrentFirst();
  const effective = holder(a)!;
  const other = holders.find((each) => each !== effective)!;
  exec(a, editText, other, [{ insert: "direct " }]);
  deepStrictEqual([named(a, other).startsWith("direct "), named(a, effective).startsWith("direct ")], [true, false]);
});
