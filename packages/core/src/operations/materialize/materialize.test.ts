// Purpose: Guards materialization: the whole root copied with sources, remapped mentions and endpoint, adoption, one-step Undo and Redo, holders copied or transferred, system references kept, nested contexts outer first and order-independent, concurrent copies converging, generations, and an unreached target.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { effectiveHolder, effectivePair } from "../../graph/associations.ts";
import { nameString, writableName } from "../../graph/content.ts";
import { child, command, id, replicas } from "../../graph/graph.test-support.ts";
import { inlineNodes } from "../../graph/inline.ts";
import { lists } from "../../graph/occurrences.ts";
import { isPresent, ownerOf, sourceRead, tupleDefinitionRead } from "../../graph/presence.ts";
import { tupleValues } from "../../graph/tuples.ts";
import { history, run } from "../../history/history.test-support.ts";
import type { NodeId } from "../../store/node-id.ts";
import { relationRecords } from "../../store/facts.ts";
import { sync } from "../../store/replicas.test-support.ts";
import { supertags, tag } from "../../tags/tags.test-support.ts";
import { copyId, type Projected } from "../../projection/address.ts";
import { holderAt } from "../../projection/holders.ts";
import { mergedList } from "../../projection/merged.ts";
import { children, field, template } from "../../projection/projection.test-support.ts";
import { deleteMe } from "../delete.ts";
import { workspace } from "../operations.test-support.ts";
import { materialize } from "./materialize.ts";
import { at, copyIn, copying, fixture, lines, listAll } from "./materialize.test-support.ts";

const R = copyIn("R");
const c = copyIn("c");
const d = copyIn("d");
const E = copyIn("E");
const T = copyIn("T");
const N = copyIn("N");

test("writing a projected node copies its whole root with sources, remapped mentions and endpoint, adopting a stored ownerless child", () => {
  const [r] = fixture();
  strictEqual(copying(r!, at(id("I"), "c", "R")), c);

  deepStrictEqual(lines(r!, id("I")), [[R, "original"]]);
  deepStrictEqual(lines(r!, R), [
    [c, "original"],
    [d, "reference"],
    [id("X"), "original"],
    [T, "original"],
    [N, "original"],
  ]);
  deepStrictEqual(lines(r!, c), [[d, "original"]]);
  deepStrictEqual(
    [R, c, d, T, N].map((copy) => [sourceRead(r!, copy), nameString(r!, copy)]),
    [
      [id("R"), "R"],
      [id("c"), "c"],
      [id("d"), "d"],
      [id("T"), ""],
      [id("N"), "￼￼"],
    ],
  );
  deepStrictEqual(inlineNodes(r!, N), [c, id("X")], "an internal mention names the copy, an external one stays");
  deepStrictEqual([tupleDefinitionRead(r!, T), ownerOf(r!, E)], [E, R], "the local endpoint is copied");
  strictEqual(ownerOf(r!, id("X")), R, "a stored ownerless child is adopted, not copied");

  history(r!).undo();
  deepStrictEqual([lines(r!, id("I")), isPresent(r!, R), ownerOf(r!, id("X"))], [[], false, undefined]);
  history(r!).redo();
  deepStrictEqual([lines(r!, id("I")), lines(r!, c), ownerOf(r!, id("X"))], [[[R, "original"]], [[d, "original"]], R]);
});

test("a holder inside the template is copied keeping the template's pair; an external holder is transferred, and Undo restores both pairs", () => {
  const [r] = fixture();
  command(r!, [child("inner", "R", { listed: false }), child("outer", "trash"), child("Y", "I")], (cmd) => {
    relationRecords.write(r!.store, id("R"), { type: "assoc", subject: id("c"), holder: id("inner") }, cmd);
    relationRecords.write(r!.store, id("R"), { type: "assoc", subject: id("X"), holder: id("outer") }, cmd);
  });
  listAll(r!, "Y", "outer");
  const inner = copyIn("inner");
  // The external holder's projection, written, stands for the holder the copying transferred.
  strictEqual(copying(r!, holderAt(r!, at(id("I"), "R"), id("X")) as Projected), id("outer"));

  deepStrictEqual(
    [effectivePair(r!, inner), ownerOf(r!, inner), sourceRead(r!, inner)],
    [{ host: R, subject: c }, R, id("inner")],
  );
  strictEqual(effectiveHolder(r!, id("R"), id("c")), id("inner"), "the template keeps its pair");
  deepStrictEqual(
    [effectivePair(r!, id("outer")), ownerOf(r!, id("outer")), lists(r!, id("trash"), id("outer"))],
    [{ host: R, subject: id("X") }, R, false],
  );
  deepStrictEqual([effectiveHolder(r!, id("R"), id("X")), lists(r!, id("Y"), id("outer"))], [undefined, true]);

  history(r!).undo();
  deepStrictEqual(
    [effectiveHolder(r!, id("R"), id("X")), ownerOf(r!, id("outer")), lists(r!, id("trash"), id("outer"))],
    [id("outer"), id("trash"), true],
  );
});

test("template references to Home and Schema stay references to them", () => {
  const [r] = workspace([{ name: "I", parent: "root" }]);
  template(r!, "A", "R");
  listAll(r!, "R", "home", "schema");
  tag(r!, "I", ["A"]);
  copying(r!, at(id("I"), "R"));
  deepStrictEqual(lines(r!, R), [
    [id("home"), "reference"],
    [id("schema"), "reference"],
  ]);
});

/** R lists C and the supertag B, which lists Z; C is tagged B, so C's projection shows Z nested. */
function nestedFixture() {
  const [r, other] = replicas([{ name: "I" }]);
  template(r!, "A", "R");
  children(r!, "R", "C", "B");
  supertags(r!, "B");
  children(r!, "B", "Z");
  tag(r!, "C", ["B"]);
  tag(r!, "I", ["A"]);
  const projectedZ = at(id("I"), "Z", "R");
  const nested: Projected = { instance: at(id("I"), "C", "R"), root: projectedZ, source: projectedZ, mode: "template" };
  return { r: r!, other: other!, nested };
}

test("a nested context is copied outer context first, and its copy does not depend on which layer was copied first", () => {
  const [C, Z] = [copyIn("C"), copyIn("Z")];
  const inner = copyId({ instance: C, root: Z, source: Z, mode: "template" });
  for (const outerFirst of [false, true]) {
    const { r, nested } = nestedFixture();
    if (outerFirst) {
      copying(r, at(id("I"), "R"));
    }
    strictEqual(copying(r, nested), inner);
    deepStrictEqual(
      [lines(r, id("I")), lines(r, C), sourceRead(r, inner)],
      [[[R, "original"]], [[inner, "original"]], Z],
      `outer first: ${outerFirst}`,
    );
  }
});

test("a nested copy reads its source's name without seeding it, so a concurrent first edit is not doubled", () => {
  const { r: a, other: b, nested } = nestedFixture();
  copying(a, at(id("I"), "R"));
  sync(a, b);
  const Z = copyIn("Z");
  run(b, (writer) => {
    writer.touch(Z);
    writableName(b, Z).insert(1, "!");
  });
  copying(a, nested);
  sync(a, b);
  for (const each of [a, b]) {
    strictEqual(nameString(each, Z), "Z!");
  }
});

test("concurrent copies with equal retirement views converge on one copy and one name; with different views they stay apart", () => {
  const [a, b] = fixture([1n, 2n]);
  copying(a!, at(id("I"), "R"));
  copying(b!, at(id("I"), "R"));
  sync(a!, b!);
  for (const each of [a!, b!]) {
    deepStrictEqual(
      [lines(each, id("I")), nameString(each, R), lines(each, c)],
      [[[R, "original"]], "R", [[d, "original"]]],
    );
  }

  const [x, y] = fixture([1n, 2n]);
  copying(x!, at(id("I"), "R"));
  run(x!, (writer) => deleteMe(writer, R, id("I")));
  strictEqual(copying(x!, at(id("I"), "R")), `${R}#1`);
  strictEqual(
    copying(y!, at(id("I"), "R")),
    R,
    "the replica that never saw the retired copy takes the first generation",
  );
});

test("re-materialization after deletion takes the next generation, and the deleted copy stays in Trash", () => {
  const [r] = fixture();
  copying(r!, at(id("I"), "R"));
  run(r!, (writer) => deleteMe(writer, R, id("I")));
  strictEqual(copying(r!, at(id("I"), "R")), `${R}#1`);
  deepStrictEqual(
    [lines(r!, id("I")), ownerOf(r!, R), lists(r!, id("trash"), R), lines(r!, `${c}#1` as NodeId)],
    [[[`${R}#1`, "original"]], id("trash"), true, [[`${d}#1`, "original"]]],
  );
});

test("intentional difference from the reference system: a target the copying never reaches gets no copy and reports none", () => {
  const [r] = fixture();
  command(r!, [child("hidden", "R", { listed: false })]);
  const result = run(r!, (writer) => materialize(writer, at(id("I"), "hidden", "R")));
  deepStrictEqual([result, r!.store.has(copyIn("hidden")), lines(r!, id("I"))], [undefined, false, [[R, "original"]]]);
});

test("writing an empty field creates a tuple sourced from the template tuple, with a value sourced from the system empty value", () => {
  const [r] = replicas([{ name: "I" }, { name: "S" }, { name: "F", parent: "S" }]);
  template(r!, "A");
  tag(r!, "F", ["fieldDefinition"]);
  field(r!, "A", "TF", "F", "default");
  tag(r!, "I", ["A"]);
  const [entry] = mergedList(r!, id("I"), { kind: "outline" });
  const tuple = copying(r!, entry!.node as Projected)!;
  const [value] = tupleValues(r!, tuple);
  deepStrictEqual(
    [lines(r!, id("I")), sourceRead(r!, tuple), tupleDefinitionRead(r!, tuple)],
    [[[tuple, "original"]], id("TF"), id("F")],
  );
  deepStrictEqual(
    [value!.link, sourceRead(r!, value!.node), nameString(r!, value!.node)],
    ["original", id("emptyValue"), ""],
  );
});
