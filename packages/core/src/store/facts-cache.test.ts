// Purpose: Guards FactsCache coherence across uncommitted writes, commits, Undo/Redo, and remote update imports.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  addTag,
  becomeTuple,
  configureField,
  create,
  createSupertag,
  editText,
  insertReference,
  move,
  setAlias,
  setTupleVertical,
} from "../index.ts";
import { setAlias as setAliasCommand } from "../commands/alias.ts";
import { editorCommand } from "../workspace/command-scope.ts";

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

test("name cache stays dirty after NAME_SEED mid-transaction commit during consecutive writes", () => {
  const replica = Workspace.create(1n, { name: "SeedDirty" });
  try {
    const tag = replica.execute(createSupertag, "Tag");
    const section = replica.execute(create, tag)!;
    replica.execute(editText, section, [{ insert: "Section" }]);
    const target = replica.execute(create, replica.system.home)!;
    replica.execute(editText, target, [{ insert: "Target" }]);
    const refInTemplate = replica.execute(
      insertReference,
      { workspace: replica.id, node: target },
      { kind: "insert", parent: section },
    )!;
    ok(replica.execute(setAlias, section, refInTemplate.node, "original"));

    const host = replica.execute(create, replica.system.home)!;
    ok(replica.execute(addTag, [host], tag));
    const projectedSection = replica.readOutline(host).rows[0]!.node;
    const projectedRef = replica.readOutline(projectedSection).rows[0]!;
    strictEqual(projectedRef.name[0]?.text, "original");

    const results = replica.execute(
      editorCommand((writer) => {
        const first = setAliasCommand(writer, projectedSection, projectedRef.node, "first");
        const second = setAliasCommand(writer, projectedSection, projectedRef.node, "original");
        return [first, second] as const;
      }),
    );
    deepStrictEqual(results, [true, true]);
    const finalSection = replica.readOutline(host).rows[0]!.node;
    strictEqual(replica.readOutline(finalSection).rows[0]?.name[0]?.text, "original");
  } finally {
    replica.close();
  }
});
