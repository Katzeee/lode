// Purpose: Guards field-value emptiness by the first tuple of a field, and that holder emptiness reads gated description and active tags.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { readDocId } from "../store/doc-id.ts";
import { real, tagEntries } from "../store/facts.ts";
import { holderIsEmpty, isEmpty } from "./emptiness.ts";
import { child, command, id, replicas } from "./graph.test-support.ts";
import { writableName } from "./content.ts";

for (const namedFirst of [false, true]) {
  test(`a parent's emptiness follows the first tuple of a field (named tuple first: ${namedFirst})`, () => {
    const [r] = replicas([{ name: "H" }, { name: "D" }]);
    const tuple = (name: string) => child(name, "H", { kind: "tuple", tupleDefinitionId: id("D") });
    const [first, second] = namedFirst ? ["T2", "T1"] : ["T1", "T2"];
    command(r!, [tuple(first), tuple(second), child("V1", "T1"), child("V2", "T2")], () =>
      writableName(r!, id("V2")).insert(0, "named"),
    );
    strictEqual(isEmpty(r!, id("H")), !namedFirst);
  });
}

test("a holder that reads real is empty whatever description it stores", () => {
  const [r] = replicas([{ name: "H" }]);
  command(r!, [child("X", "H", { description: "note" })]);
  strictEqual(holderIsEmpty(r!, id("X")), false);
  command(r!, [], (cmd) => real.write(r!.store, id("X"), cmd));
  strictEqual(holderIsEmpty(r!, id("X")), true);
});

test("a holder with an active tag is not empty until its tag is removed", () => {
  const [r] = replicas([{ name: "K" }, { name: "T" }]);
  const localDoc = readDocId(r!.store.doc)!;
  command(r!, [], (cmd) => tagEntries.add(r!.store, id("K"), { workspace: localDoc, node: id("T") }, cmd));
  strictEqual(holderIsEmpty(r!, id("K")), false);
  command(r!, [], (cmd) => tagEntries.removeTarget(r!.store, id("K"), { workspace: localDoc, node: id("T") }, cmd));
  strictEqual(holderIsEmpty(r!, id("K")), true);
});
