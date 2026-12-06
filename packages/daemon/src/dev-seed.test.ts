// Purpose: Guards seed selection and the M2 scenarios after the daemon has saved and closed each copy.

import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isProjected, Workspace, type OutlineNameRun } from "@lode/core";
import { latestSnapshot } from "@lode/store/snapshot";
import { seedWorkspace } from "./dev-seed.ts";

test("the development seed reopens the current copy and starts a distinct workspace on request", async () => {
  const root = await mkdtemp(join(tmpdir(), "lode-test-seed-"));
  try {
    const original = await seedWorkspace(root);
    strictEqual(await seedWorkspace(root), original);
    const initial = latestSnapshot(original);
    const workspace = Workspace.open(initial.snapshot, 2n);
    try {
      const rows = workspace.readOutline(workspace.system.home).rows;
      const projected = rows.find((row) => title(row.name) === "界面对齐");
      const edited = rows.find((row) => title(row.name) === "验收记录");
      const source = rows.find((row) => title(row.name) === "Design Notes");
      const references = rows.find((row) => title(row.name) === "验收资料");
      ok(projected && edited && source && references);
      const template = workspace.readOutline(projected.node).rows[0];
      const local = workspace.readOutline(edited.node).rows[0];
      ok(template && local);
      deepStrictEqual([title(template.name), isProjected(template.node)], ["检查清单", true]);
      deepStrictEqual([title(local.name), isProjected(local.node)], ["本地检查清单", false]);

      const alias = workspace.readOutline(references.node).rows[0];
      ok(alias);
      deepStrictEqual([alias.node, alias.link, title(alias.name)], [source.node, "reference", "设计参考"]);

      const [day] = workspace.readJournalDefaultTags("day");
      ok(day);
      strictEqual(title(workspace.readNodeHeader(day).name), "day");
      strictEqual(title(workspace.readOutline(day).rows[0]?.name ?? []), "每日计划");
    } finally {
      workspace.close();
    }
    const fresh = await seedWorkspace(root, { fresh: true });
    notStrictEqual(fresh, original);
    strictEqual(await seedWorkspace(root), fresh);
    notStrictEqual(latestSnapshot(fresh).version.id, initial.version.id);
    strictEqual(latestSnapshot(original).version.id, initial.version.id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function title(name: readonly OutlineNameRun[]): string {
  return name.map((run) => run.text).join("");
}
