// Purpose: Guards that the address-level owner guard applies each end's known protection whatever the other end is, and decides the same before and after a projected end is materialized.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { id } from "../graph/graph.test-support.ts";
import { run } from "../history/history.test-support.ts";
import { isProjected, type NodeAddress } from "../projection/address.ts";
import { I, tagged } from "../commands/commands.test-support.ts";
import { at } from "./materialize/materialize.test-support.ts";
import { materialize } from "./materialize/materialize.ts";
import { canOwn } from "./command-guards.ts";

test("an ordinary, projected or protected node and owner: a protected end refuses whatever the other end is, before and after materializing", () => {
  const kinds = ["ordinary", "projected", "protected"] as const;
  for (const subjectKind of kinds) {
    for (const ownerKind of kinds) {
      const [r] = tagged(
        ["c", "d"],
        [
          { name: "X", parent: "home" },
          { name: "P", parent: "home" },
        ],
      );
      const subject: NodeAddress =
        subjectKind === "projected" ? at(I, "c") : id(subjectKind === "protected" ? "doc:supertag:meta:tags" : "X");
      const owner: NodeAddress =
        ownerKind === "projected" ? at(I, "d") : id(ownerKind === "protected" ? "supertag" : "P");
      const expected = subjectKind !== "protected" && ownerKind !== "protected";
      const before = canOwn(r!, subject, owner);
      const real = (address: NodeAddress) =>
        isProjected(address) ? run(r!, (writer) => materialize(writer, address))! : address;
      const after = canOwn(r!, real(subject), real(owner));
      deepStrictEqual([subjectKind, ownerKind, before, after], [subjectKind, ownerKind, expected, expected]);
    }
  }
});
