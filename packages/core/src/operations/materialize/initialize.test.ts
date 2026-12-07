// Purpose: Guards initialization on Add tag: a non-empty default is filled on the first apply with its value, an empty default stays projected, a field the instance has is never refilled, the default follows the actual tag order after the add, and a reference default stays a reference.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { nameString } from "../../graph/content.ts";
import { child, command, id, replicas, type Replica } from "../../graph/graph.test-support.ts";
import { ownerOf, sourceRead, tupleDefinitionRead } from "../../graph/presence.ts";
import { tupleValues } from "../../graph/tuples.ts";
import { run } from "../../history/history.test-support.ts";
import { sync } from "../../store/replicas.test-support.ts";
import { supertags, tag } from "../../tags/tags.test-support.ts";
import type { NodeId } from "../../store/node-id.ts";
import { copyId, type Projected } from "../../projection/address.ts";
import { mergedList } from "../../projection/merged.ts";
import { field, nameAs, template } from "../../projection/projection.test-support.ts";
import { addTemplate } from "../tags.ts";
import { deleteMe } from "../delete.ts";
import { moveChildTo } from "../owner.ts";
import { initialize } from "./initialize.ts";
import { at, copyIn, copying, lines, listAll } from "./materialize.test-support.ts";

/**
 * Supertag A with field TF of F holding "default", TG of G holding an empty value, TX of F2 referencing
 * the named X, TE of F3 holding an empty value then "later", and TY of F4 referencing the empty Y.
 */
function fixture(): Replica {
  const [r] = replicas([
    { name: "I" },
    { name: "S" },
    { name: "F", parent: "S" },
    { name: "F2", parent: "S" },
    { name: "G", parent: "S" },
    { name: "X", parent: "S" },
    { name: "F3", parent: "S" },
    { name: "F4", parent: "S" },
    { name: "Y", parent: "S" },
  ]);
  template(r!, "A");
  field(r!, "A", "TF", "F", "default");
  command(r!, [child("TG", "A", { kind: "tuple", tupleDefinitionId: id("G") }), child("empty", "TG")]);
  field(r!, "A", "TX", "F2");
  listAll(r!, "TX", "X");
  nameAs(r!, "X", "external");
  command(r!, [child("TE", "A", { kind: "tuple", tupleDefinitionId: id("F3") }), child("E", "TE"), child("V", "TE")]);
  nameAs(r!, "V", "later");
  field(r!, "A", "TY", "F4");
  listAll(r!, "TY", "Y");
  return r!;
}

/** Add tag as one command: the tag, then initialization on the state the tag leaves. */
function addTag(r: Replica, host: string, tagged: string): void {
  run(r, (writer) => {
    addTemplate(writer, id(host), id(tagged));
    initialize(writer, id(host));
  });
}

const fieldCopy = (instance: string, tuple: string) =>
  copyId({ instance: id(instance), root: id(tuple), source: id(tuple), mode: "template" });

test("the first apply fills a default with its value (DEFAULT-FIRST-APPLY-01)", () => {
  const r = fixture();
  addTag(r, "I", "A");
  const copy = fieldCopy("I", "TF");
  deepStrictEqual([sourceRead(r, copy), tupleDefinitionRead(r, copy), ownerOf(r, copy)], [id("TF"), id("F"), id("I")]);
  const [value] = tupleValues(r, copy);
  deepStrictEqual(
    [value!.link, sourceRead(r, value!.node), nameString(r, value!.node)],
    ["original", id("default"), "default"],
  );
});

test("an empty default stays projected", () => {
  const r = fixture();
  addTag(r, "I", "A");
  strictEqual(r.store.has(fieldCopy("I", "TG")), false);
  const entry = mergedList(r, id("I"), { kind: "outline" }).find((each) => each.template === id("TG"));
  deepStrictEqual([entry?.filledBy, (entry?.node as Projected).mode], ["projection", "emptyField"]);
});

test("an empty first value keeps a field projected, even with a later value or as an external reference", () => {
  const r = fixture();
  addTag(r, "I", "A");
  deepStrictEqual(
    ["TE", "TY"].map((tuple) => r.store.has(fieldCopy("I", tuple))),
    [false, false],
  );
});

test("a projected first value is judged as the projection shows it: a child moved out of its copy reads as a reference, so the field is filled", () => {
  // TF's first value V is a tuple of G whose only value E is empty, so V's source reads empty.
  const [r] = replicas([{ name: "I" }, { name: "P", parent: "I" }, { name: "S" }, { name: "F", parent: "S" }]);
  template(r!, "A");
  command(r!, [
    child("TF", "A", { kind: "tuple", tupleDefinitionId: id("F") }),
    child("V", "TF", { kind: "tuple", tupleDefinitionId: id("G") }),
    child("E", "V"),
  ]);
  tag(r!, "I", ["A"]);
  const TF = copyIn("TF", "TF");
  const V = copyIn("V", "TF");
  const E = copyIn("E", "TF");
  copying(r!, at(id("I"), "TF"));
  run(r!, (writer) => moveChildTo(writer, E, V, id("P")));
  run(r!, (writer) => deleteMe(writer, TF, id("I")));
  // V's projection now lists E's copy, still current under P, by reference: the first value is not empty.
  addTag(r!, "I", "A");
  deepStrictEqual(
    [lines(r!, id("I")).map(([node]) => node), lines(r!, `${V}#1` as NodeId), ownerOf(r!, E)],
    [[id("P"), `${TF}#1`], [[E, "reference"]], id("P")],
  );
});

test("a field the instance already has is never refilled, even when empty (DEFAULT-CLEAR-REAPPLY-01)", () => {
  const r = fixture();
  command(r, [child("own", "I", { kind: "tuple", tupleDefinitionId: id("F") }), child("cleared", "own")]);
  addTag(r, "I", "A");
  deepStrictEqual(
    lines(r, id("I")).map(([node]) => node),
    [id("own"), fieldCopy("I", "TX")],
  );
});

test("a default that references an external node stays a reference", () => {
  const r = fixture();
  addTag(r, "I", "A");
  deepStrictEqual([lines(r, fieldCopy("I", "TX")), ownerOf(r, id("X"))], [[[id("X"), "reference"]], id("S")]);
});

test("the default comes from the tag order the addition actually leaves", () => {
  const [a, b] = replicas([
    { name: "H" },
    { name: "S" },
    { name: "F", parent: "S" },
    { name: "A" },
    { name: "B" },
    { name: "C" },
  ]);
  supertags(a!, "A", "B", "C");
  field(a!, "B", "BF", "F", "b-default");
  field(a!, "C", "CF", "F", "c-default");
  sync(a!, b!);
  tag(a!, "H", ["A"]);
  tag(b!, "H", ["B"]);
  sync(a!, b!);
  // Adding C after observing A and B appends C last ([A, B, C]), so C supplies the field's default.
  addTag(a!, "H", "C");
  const [copy] = lines(a!, id("H"));
  const [value] = tupleValues(a!, copy![0]);
  strictEqual(nameString(a!, value!.node), "c-default");
});

test("intentional difference from the reference system: extending a supertag does not materialize parent defaults onto the child supertag", () => {
  const r = fixture();
  template(r, "Child");
  addTag(r, "Child", "A");
  // Child supertag keeps A's default field projected rather than freezing a local copy onto Child.
  strictEqual(r.store.has(fieldCopy("Child", "TF")), false);
  const entry = mergedList(r, id("Child"), { kind: "outline" }).find((each) => each.template === id("TF"));
  deepStrictEqual([entry?.filledBy, (entry?.node as Projected).mode], ["projection", "template"]);
  // Updating A's default propagates live through Child to new instances tagged with Child.
  nameAs(r, "default", "updated-");
  addTag(r, "I", "Child");
  const [value] = tupleValues(r, fieldCopy("I", "TF"));
  strictEqual(nameString(r, value!.node), "updated-default");
});
