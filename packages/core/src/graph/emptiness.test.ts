// Purpose: Guards field-value emptiness by the first tuple of a field, and that holder emptiness reads the gated description and every live metanode.

import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { writeReal } from "../store/records.ts";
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
  command(r!, [], () => writeReal(r!.store, id("X"), r!.store.doc.peerIdStr));
  strictEqual(holderIsEmpty(r!, id("X")), true);
});

test("a holder whose second live metanode, which only concurrent first tags leave, lists a child is not empty, though its effective metanode is empty", () => {
  const [r] = replicas([{ name: "K" }]);
  command(
    r!,
    [
      child("K:m1", "K", { listed: false, kind: "metanode" }),
      child("K:m2", "K", { listed: false, kind: "metanode" }),
      child("T", "K:m2"),
    ],
    () => {},
    [
      { host: id("K"), relation: { type: "meta", target: id("K:m1") } },
      { host: id("K"), relation: { type: "meta", target: id("K:m2") } },
    ],
  );
  strictEqual(holderIsEmpty(r!, id("K")), false);
});
