// Purpose: Guards entry, option selection, ownership and Undo for field values.

import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { child, command, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { isPresent, ownerOf, sourceRead } from "../graph/presence.ts";
import { tupleValues } from "../graph/tuples.ts";
import { history } from "../history/history.test-support.ts";
import {
  Workspace,
  addFieldOptionSource,
  becomeTuple,
  configureField,
  create,
  enterReference as enterReferenceCommand,
  pickFieldOption,
} from "../index.ts";
import { insertListing } from "../store/listings.ts";
import type { NodeId } from "../store/node-id.ts";
import { support } from "../store/facts.ts";
import { name, tag } from "../tags/tags.test-support.ts";
import { mergedList } from "../projection/merged.ts";
import { childrenOf } from "../projection/readers.ts";
import type { Projected } from "../projection/address.ts";
import { field, template } from "../projection/projection.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { exec, named, typed, version } from "./commands.test-support.ts";
import { deleteOccurrence } from "./delete.ts";
import { addTag } from "./tags.ts";
import { editText } from "./text.ts";
import { enterReference, replaceFieldValue } from "./values.ts";

const home = id("home");
const trash = id("trash");
const X = id("X");
const FT = id("FT");
const Z = id("Z");

const values = (r: Replica, tuple: NodeId) => tupleValues(r, tuple).map((value) => value.node);

test("picking a field option inserts a fresh field with a blank value and the same definition, undoable in one step", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home } = workspace.system;
    const field = (parent: NodeId, name: string, value: string) =>
      workspace.execute(becomeTuple, { parent, node: workspace.execute(create, parent)! }, { name }, value)!;
    const sourceGroup = workspace.execute(create, home)!;
    const option = field(sourceGroup, "Field option", "Source value");
    const definition = workspace.readNodeHeader(option).definition;
    const sourceValues = workspace.readOutline(option).rows;

    for (const mode of ["replace", "append", "empty slot"] as const) {
      const destination = field(home, "Choose a field", mode === "empty slot" ? "" : "Current value");
      const destinationDefinition = workspace.readNodeHeader(destination).definition!;
      ok(workspace.execute(configureField, destinationDefinition, { dataType: "options", autocollect: false }));
      ok(workspace.execute(addFieldOptionSource, destinationDefinition, sourceGroup));
      deepStrictEqual(workspace.readFieldOptions(destinationDefinition), [option]);
      const before = workspace.readOutline(destination).rows;
      const picked =
        mode === "empty slot"
          ? workspace.execute(enterReferenceCommand, { parent: destination, node: before[0]!.node }, option, "pick")
          : workspace.execute(pickFieldOption, destination, option, mode);
      ok(picked);
      const after = workspace.readOutline(destination).rows;
      strictEqual(after.length, mode === "append" ? 2 : 1);
      if (mode === "append") {
        strictEqual(after[0]!.node, before[0]!.node);
      }
      const nested = after.at(-1)!;
      notStrictEqual(nested.node, option);
      strictEqual(nested.link, "original");
      strictEqual(nested.definition, definition);
      const nestedValues = workspace.readOutline(nested.node).rows;
      strictEqual(nestedValues.length, 1);
      notStrictEqual(nestedValues[0]!.node, sourceValues[0]!.node);
      strictEqual(nestedValues[0]!.link, "original");
      deepStrictEqual(nestedValues[0]!.name, []);
      deepStrictEqual(workspace.readOutline(option).rows, sourceValues);
      ok(workspace.undo());
      deepStrictEqual(workspace.readOutline(destination).rows, before);
    }
  } finally {
    workspace.close();
  }
});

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
  tag(r!, "F", ["fieldDefinition"]);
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
    support.write(r.store, FT, cmd);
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
      support.write(r.store, id("G"), cmd);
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

test("replaceFieldValue swaps only the primary value atomically, preserves additional sibling values and their subtrees, and restores everything in one Undo", () => {
  const [r] = workspace([
    { name: "X", parent: "home" },
    { name: "optA", parent: "home" },
    { name: "optB", parent: "home" },
    { name: "S" },
    { name: "F", parent: "S" },
  ]);
  field(r!, "X", "FT", "F", "initial");
  command(r!, [child("note", "FT"), child("sub", "note")]);
  name(r!, "note");
  name(r!, "sub");
  strictEqual(exec(r!, replaceFieldValue, FT, id("optA")), true);
  deepStrictEqual(values(r!, FT), [id("optA"), id("note")]);

  strictEqual(exec(r!, replaceFieldValue, FT, id("optB")), true);
  deepStrictEqual(values(r!, FT), [id("optB"), id("note")]);
  deepStrictEqual(listedNodes(r!, id("note")), [id("sub")]);

  // Choosing the already-primary value is a strict no-op (version untouched).
  const afterReplace = version(r!);
  strictEqual(exec(r!, replaceFieldValue, FT, id("optB")), false);
  deepStrictEqual(version(r!), afterReplace);

  // Single Undo restores optA as primary while keeping the sibling note and its subtree intact.
  history(r!).undo();
  deepStrictEqual(values(r!, FT), [id("optA"), id("note")]);
  deepStrictEqual(listedNodes(r!, id("note")), [id("sub")]);
});
