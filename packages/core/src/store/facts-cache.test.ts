// Purpose: Guards FactsCache coherence across uncommitted writes, commits, Undo/Redo, and remote update imports.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  becomeTuple,
  configureField,
  create,
  createSupertag,
  editText,
  move,
  setTupleVertical,
} from "../index.ts";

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

      // Verify name, listing, and ownership caches across local edits, moves, Undo/Redo, and remote imports.
      const folder = replicaA.execute(create, replicaA.system.home)!;
      const item = replicaA.execute(create, replicaA.system.home)!;
      replicaA.execute(editText, item, [{ insert: "Alpha" }]);
      strictEqual(replicaA.readNodeHeader(item).name[0]?.text, "Alpha");
      ok(replicaA.execute(move, { parent: replicaA.system.home, node: item }, folder));
      deepStrictEqual(
        replicaA.readOutline(folder).rows.map((r) => r.node),
        [item],
      );
      ok(replicaA.undo());
      deepStrictEqual(replicaA.readOutline(folder).rows, []);
      ok(replicaA.redo());
      deepStrictEqual(
        replicaA.readOutline(folder).rows.map((r) => r.node),
        [item],
      );
      const beforeMoveSync = replicaB.version();
      replicaB.importUpdates(replicaA.exportUpdates(beforeMoveSync));
      deepStrictEqual(
        replicaB.readOutline(folder).rows.map((r) => r.node),
        [item],
      );
      strictEqual(replicaB.readNodeHeader(item).name[0]?.text, "Alpha");
    } finally {
      replicaB.close();
    }
  } finally {
    replicaA.close();
  }
});
