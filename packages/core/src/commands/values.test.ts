// Purpose: Guards field and application values: entering a reference into an empty value at its place with every ownership rule, deleting a last owned or referenced value with Undo and Redo, and the tag application's values beside plain and empty ones.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { child, command, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { isPresent, ownerOf, sourceRead } from "../graph/presence.ts";
import { tupleValues } from "../graph/tuples.ts";
import { history } from "../history/history.test-support.ts";
import { insertListing } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";
import { writeSupport } from "../store/records.ts";
import { applications, rawTagValues } from "../tags/fold.ts";
import { name, supertags, tag } from "../tags/tags.test-support.ts";
import { mergedList } from "../projection/merged.ts";
import { childrenOf } from "../projection/readers.ts";
import type { Projected } from "../projection/address.ts";
import { field, template } from "../projection/projection.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { exec, named, typed, version } from "./commands.test-support.ts";
import { deleteOccurrence } from "./delete.ts";
import { addTag, removeTag } from "./tags.ts";
import { editText } from "./text.ts";
import { enterReference } from "./values.ts";

const home = id("home");
const trash = id("trash");
const X = id("X");
const FT = id("FT");
const Z = id("Z");

const values = (r: Replica, tuple: NodeId) => tupleValues(r, tuple).map((value) => value.node);
const tags = (r: Replica, host: NodeId) => rawTagValues(r, host).map((value) => value.node);

/** X in Home with field FT of F listing a, the empty E and b, all owned by FT; Z in Home; S holds F. */
function fieldWithEmpty(): Replica {
  const [r] = workspace([
    { name: "X", parent: "home" },
    { name: "Z", parent: "home" },
    { name: "S" },
    { name: "F", parent: "S" },
  ]);
  field(r!, "X", "FT", "F", "a");
  command(r!, [child("E", "FT"), child("b", "FT")]);
  name(r!, "b");
  return r!;
}

test("MULTISOURCE-REF-EMPTY-01: a reference entered into a projected empty field materializes it and takes the empty value's place, which goes to Trash", () => {
  const [r] = workspace([
    { name: "I", parent: "home" },
    { name: "Z", parent: "home" },
    { name: "S" },
    { name: "F", parent: "S" },
  ]);
  template(r!, "A");
  command(r!, [child("TF", "A", { kind: "tuple", tupleDefinitionId: id("F") }), child("default", "TF")]);
  exec(r!, addTag, [id("I")], id("A"));
  const shown = mergedList(r!, id("I"), { kind: "outline" }).find((entry) => entry.template === id("TF"))!
    .node as Projected;
  strictEqual(exec(r!, enterReference, { parent: shown, node: childrenOf(r!, shown)[0]!.node }, Z, "paste"), true);
  const copy = listedNodes(r!, id("I"))[0]!;
  const input = listedNodes(r!, trash)[0]!;
  deepStrictEqual(
    [values(r!, copy), ownerOf(r!, Z), ownerOf(r!, input), sourceRead(r!, input)],
    [[Z], home, trash, id("emptyValue")],
  );
});

test("a pasted reference takes the empty value's position; an owned empty value goes to the top of Trash", () => {
  const r = fieldWithEmpty();
  strictEqual(exec(r, enterReference, { parent: FT, node: id("E") }, Z, "paste"), true);
  deepStrictEqual(
    [values(r, FT), ownerOf(r, Z), listedNodes(r, trash)[0], ownerOf(r, id("E"))],
    [[id("a"), Z, id("b")], home, id("E"), trash],
  );
});

test("an empty value the field does not own is only unlisted", () => {
  const r = fieldWithEmpty();
  command(r, [child("O", "home")], (cmd) => {
    insertListing(r.store, FT, id("O"), 0);
    writeSupport(r.store, FT, cmd);
  });
  exec(r, enterReference, { parent: FT, node: id("O") }, Z, "paste");
  deepStrictEqual(
    [values(r, FT), ownerOf(r, id("O")), lists(r, trash, id("O"))],
    [[Z, id("a"), id("E"), id("b")], home, false],
  );
});

test("a target the field already lists is refused when pasted, and swaps with the empty value, which is left unlisted and ownerless, when picked", () => {
  const r = fieldWithEmpty();
  const before = version(r);
  strictEqual(exec(r, enterReference, { parent: FT, node: id("E") }, id("b"), "paste"), false);
  deepStrictEqual(version(r), before);
  strictEqual(exec(r, enterReference, { parent: FT, node: id("E") }, id("b"), "pick"), true);
  deepStrictEqual(
    [values(r, FT), ownerOf(r, id("E")), lists(r, trash, id("E"))],
    [[id("a"), id("b")], undefined, false],
  );
});

test("a target with no owner becomes the field's, and a target in Trash leaves Trash and becomes the field's", () => {
  const r = fieldWithEmpty();
  command(r, [{ id: id("W"), listed: false }]);
  exec(r, enterReference, { parent: FT, node: id("E") }, id("W"), "paste");
  exec(r, deleteOccurrence, { parent: home, node: Z });
  command(r, [child("E2", "FT")]);
  exec(r, enterReference, { parent: FT, node: id("E2") }, Z, "paste");
  deepStrictEqual(
    [ownerOf(r, id("W")), ownerOf(r, Z), lists(r, trash, Z), values(r, FT)],
    [FT, FT, false, [id("a"), id("W"), id("b"), Z]],
  );
});

for (const owned of [true, false]) {
  test(`A6 FIELD-LAST-VALUE-01: deleting the last ${owned ? "owned" : "referenced"} value leaves a real empty value, and Undo and Redo restore each state`, () => {
    const r = fieldWithEmpty();
    command(r, [child("FT2", "X", { kind: "tuple", tupleDefinitionId: id("F") }), child("keep", "FT2")]);
    command(r, [child("G", "X", { kind: "tuple", tupleDefinitionId: id("F") })], (cmd) => {
      insertListing(r.store, id("G"), owned ? id("g") : Z);
      writeSupport(r.store, id("G"), cmd);
    });
    if (owned) {
      command(r, [child("g", "G", { listed: false })]);
    }
    const value = owned ? id("g") : Z;
    exec(r, deleteOccurrence, { parent: id("G"), node: value });
    const [empty] = values(r, id("G"));
    deepStrictEqual(
      [ownerOf(r, value), lists(r, trash, value), ownerOf(r, empty!), values(r, id("FT2")), listedNodes(r, X)],
      [owned ? trash : home, owned, id("G"), [id("keep")], [FT, id("FT2"), id("G")]],
    );
    exec(r, editText, empty!, typed("kept"));
    deepStrictEqual([values(r, id("G")), named(r, empty!)], [[empty], "kept"]);
    history(r).undo();
    history(r).undo();
    deepStrictEqual(
      [values(r, id("G")), ownerOf(r, value), isPresent(r, empty!)],
      [[value], owned ? id("G") : home, false],
    );
    history(r).redo();
    deepStrictEqual([values(r, id("G")), ownerOf(r, empty!)], [[empty], id("G")]);
  });
}

/** X in Home whose application holds the owned plain value "note", and supertags T and U. */
function plainApplication(): Replica {
  const [r] = workspace([
    { name: "X", parent: "home" },
    { name: "T", parent: "schema" },
    { name: "U", parent: "schema" },
  ]);
  supertags(r!, "T", "U");
  command(
    r!,
    [
      child("X:meta", "X", { listed: false, kind: "metanode" }),
      child("X:meta:tags", "X:meta", { kind: "tuple", tupleDefinitionId: id("tags") }),
      child("note", "X:meta:tags"),
    ],
    () => {},
    [{ host: X, relation: { type: "meta", target: id("X:meta") } }],
  );
  name(r!, "note");
  return r!;
}

test("A4 meta-text-value: a tag is appended after an owned plain value, and removing it keeps the application attached with that value", () => {
  const r = plainApplication();
  exec(r, addTag, [X], id("T"));
  deepStrictEqual(tags(r, X), [id("note"), id("T")]);
  exec(r, removeTag, [X], id("T"));
  deepStrictEqual([tags(r, X), applications(r, id("X:meta"))], [[id("note")], [id("X:meta:tags")]]);
});

test("A4: an unnamed, contentless tag definition in first place is replaced by the next tag and only unlisted", () => {
  const r = plainApplication();
  command(r, [{ id: id("Q"), parent: id("schema"), listed: true }, child("Y", "home")]);
  tag(r, "Q", ["supertag"]);
  tag(r, "Y", ["Q"]);
  exec(r, addTag, [id("Y")], id("U"));
  deepStrictEqual([tags(r, id("Y")), ownerOf(r, id("Q")), lists(r, trash, id("Q"))], [[id("U")], id("schema"), false]);
});

test("A4 SUPERTAG-ROLE-META-DETACH-01: deleting a tag value keeps the application attached with an empty value", () => {
  const r = plainApplication();
  exec(r, addTag, [X], id("T"));
  exec(r, deleteOccurrence, { parent: id("X:meta:tags"), node: id("note") });
  exec(r, deleteOccurrence, { parent: id("X:meta:tags"), node: id("T") });
  const [empty] = tags(r, X);
  deepStrictEqual(
    [applications(r, id("X:meta")), ownerOf(r, empty!), named(r, empty!)],
    [[id("X:meta:tags")], id("X:meta:tags"), ""],
  );
});
