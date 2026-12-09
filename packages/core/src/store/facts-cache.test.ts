// Purpose: Guards FactsCache coherence across uncommitted writes, commits, Undo/Redo, and remote update imports.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, becomeTuple, configureField, create, createSupertag, setTupleVertical } from "../index.ts";

test("FactsCache stays coherent across sequential writes, Undo, Redo, and remote importUpdates", () => {
  const replicaA = Workspace.create(1n, { name: "CacheA" });
  try {
    const tag = replicaA.execute(createSupertag, "Task");
    const leaf = replicaA.execute(create, tag)!;
    const tuple = replicaA.execute(becomeTuple, { parent: tag, node: leaf }, { name: "Priority" }, "")!;
    const def = replicaA.readOutline(tag).rows[0]!.definition!;

    strictEqual(replicaA.readFieldConfig(def).dataType, "plain");
    ok(replicaA.execute(configureField, def, { dataType: "options", required: true }));
    strictEqual(replicaA.readFieldConfig(def).dataType, "options");
    strictEqual(replicaA.readFieldConfig(def).required, true);

    ok(replicaA.execute(setTupleVertical, tuple, true));
    strictEqual(replicaA.isTupleVertical(tuple), true);

    ok(replicaA.undo());
    strictEqual(replicaA.isTupleVertical(tuple), false);
    ok(replicaA.redo());
    strictEqual(replicaA.isTupleVertical(tuple), true);

    const replicaB = Workspace.open(replicaA.snapshot(), 2n);
    try {
      strictEqual(replicaB.readFieldConfig(def).dataType, "options");
      strictEqual(replicaB.isTupleVertical(tuple), true);

      const since = replicaB.version();
      ok(replicaA.execute(configureField, def, { dataType: "integer", minValue: 1, maxValue: 5 }));
      replicaB.importUpdates(replicaA.exportUpdates(since));

      const synced = replicaB.readFieldConfig(def);
      deepStrictEqual(
        { dataType: synced.dataType, minValue: synced.minValue, maxValue: synced.maxValue },
        { dataType: "integer", minValue: 1, maxValue: 5 },
      );
    } finally {
      replicaB.close();
    }
  } finally {
    replicaA.close();
  }
});
