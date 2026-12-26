// Purpose: Guards seed selection and the M2 scenarios after the daemon has saved and closed each copy.

import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { editText, isProjected, Workspace, type NodeAddress, type OutlineNameRun } from "@lode/core";
import { latestSnapshot } from "@lode/store/snapshot";
import { readSeedOutlinePreset, seedWorkspace } from "./dev-seed.ts";
import { ensureNodeJapaneseKanjiReader } from "./japanese-reader.ts";
import { SearchIndex } from "./search-index.ts";

test("the development seed reopens the current copy and starts a distinct workspace on request", async () => {
  const root = await mkdtemp(join(tmpdir(), "lode-test-seed-"));
  try {
    const original = await seedWorkspace(root);
    strictEqual(await seedWorkspace(root), original);
    const initial = latestSnapshot(original);
    const workspace = Workspace.open(initial.snapshot, 2n);
    try {
      const { home } = workspace.system;
      const live = child(workspace, home, "发布说明");
      const showcase = child(workspace, home, "阶段三状态演示");
      const taskBoard = child(workspace, showcase.node, "任务样例");
      const preset = await readSeedOutlinePreset(original);
      ok(preset !== undefined);
      deepStrictEqual(preset, {
        workspace: workspace.id,
        expandedPaths: [
          [home, live.node],
          [home, showcase.node],
          [home, showcase.node, taskBoard.node],
        ],
        extraWorkspaces: [`${original}-shared`],
      });
      strictEqual(workspace.usesPersonalViews(), false);
      verifyTemplateScenarios(workspace);
      await verifyReleaseScenarios(workspace);
      verifyJournalScenarios(workspace);

      // Verify companion multi-editor shared workspace for Personal View testing.
      const sharedDir = preset.extraWorkspaces?.[0];
      ok(sharedDir !== undefined);
      const sharedWorkspace = Workspace.open(latestSnapshot(sharedDir).snapshot, 3n);
      try {
        deepStrictEqual(sharedWorkspace.readWorkspaceEditors(), ["local", "teammate"]);
        strictEqual(sharedWorkspace.usesPersonalViews(), true);
        ok(
          workspace.readNavigation("sidebarAreas").some((area) => area.workspace === sharedWorkspace.id),
          "Primary seed workspace must register the shared team workspace in sidebarAreas",
        );
        const reqTag = child(sharedWorkspace, sharedWorkspace.system.schema, "需求");
        const reqHomepage = sharedWorkspace.readSupertagHomepage(reqTag.node, "local");
        ok(reqHomepage !== undefined && reqHomepage.entries.length >= 2);
        strictEqual(reqHomepage.entries[0]!.view.hasPersonalOverride, true);
        strictEqual(reqHomepage.entries[1]!.view.hasPersonalOverride, false);
      } finally {
        sharedWorkspace.close();
      }
    } finally {
      workspace.close();
    }
    const fresh = await seedWorkspace(root, { fresh: true });
    notStrictEqual(fresh, original);
    strictEqual(await seedWorkspace(root), fresh);
    const freshId = latestSnapshot(fresh).version.id;
    notStrictEqual(freshId, initial.version.id);
    strictEqual((await readSeedOutlinePreset(fresh))?.workspace, freshId);
    strictEqual(latestSnapshot(original).version.id, initial.version.id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function verifyTemplateScenarios(workspace: Workspace): void {
  const { home, schema } = workspace.system;
  const live = child(workspace, home, "发布说明");
  const edited = reviewRow(workspace);
  const draft = child(workspace, home, "草稿");
  const definition = child(workspace, schema, "任务");
  const published = child(workspace, schema, "界面");
  const publishedReference = child(workspace, home, "界面");
  deepStrictEqual(draft.tags, []);
  deepStrictEqual(
    live.tags.map(({ node }) => node),
    [definition.node],
  );
  deepStrictEqual([published.isSupertag, published.link], [true, "original"]);
  deepStrictEqual(
    [publishedReference.node, publishedReference.isSupertag, publishedReference.link],
    [published.node, true, "reference"],
  );
  deepStrictEqual(
    edited.tags.map(({ node }) => node),
    [definition.node, published.node],
  );
  ok(isProjected(child(workspace, edited.node, "间距").node));

  const sourceBranch = child(workspace, definition.node, "清单");
  const liveBranch = child(workspace, live.node, "清单");
  const editedBranch = child(workspace, edited.node, "清单");
  const liveItem = child(workspace, liveBranch.node, "面包屑");
  const editedItem = child(workspace, editedBranch.node, "已查面包屑");
  ok(isProjected(liveItem.node));
  ok(!isProjected(editedItem.node));
  const sourceItem = child(workspace, sourceBranch.node, "面包屑");
  const sourceSibling = child(workspace, sourceBranch.node, "圆点");
  const separateBranch = child(workspace, definition.node, "备注");
  workspace.execute(editText, sourceItem.node, [{ insert: "复查" }]);
  workspace.execute(editText, sourceSibling.node, [{ insert: "复查" }]);
  workspace.execute(editText, separateBranch.node, [{ insert: "补充" }]);
  child(workspace, liveBranch.node, "复查面包屑");
  child(workspace, liveBranch.node, "复查圆点");
  child(workspace, editedBranch.node, "已查面包屑");
  child(workspace, editedBranch.node, "圆点");
  child(workspace, live.node, "补充备注");
  child(workspace, edited.node, "补充备注");
}

async function verifyReleaseScenarios(workspace: Workspace): Promise<void> {
  const { home, trash } = workspace.system;
  const draft = child(workspace, home, "草稿");
  const live = child(workspace, home, "发布说明");
  const original = child(workspace, draft.node, "发布说明");
  const plain = child(workspace, live.node, "发布说明");
  const edited = reviewRow(workspace);
  const alias = child(workspace, edited.node, "草稿链接");
  const trashed = child(workspace, trash, "旧稿");
  deepStrictEqual([original.link, original.hasChildren], ["original", true]);
  deepStrictEqual([plain.node, plain.link, plain.hasAlias], [original.node, "reference", false]);
  deepStrictEqual(
    plain.tags.map((tag) => title(tag.name)),
    ["界面"],
  );
  deepStrictEqual([alias.node, alias.link, alias.hasAlias], [original.node, "reference", true]);
  child(workspace, draft.node, "");
  child(workspace, trashed.node, "附注");
  ok(edited.name.some((run) => run.bold && run.text === "Release candidate"));
  ok(edited.name.some((run) => run.italic && run.text === "键盘导航与中文输入"));
  ok(edited.name.some((run) => run.strike && run.text === "旧快捷键"));
  ok(edited.name.some((run) => run.code && run.text === "Ctrl+K"));

  const index = new SearchIndex(":memory:");
  try {
    const records = [...workspace.searchIndexNodes()].map((node) => ({
      node,
      record: workspace.readSearchIndexRecord(node),
    }));
    await index.commitPreparedBatchAsync(workspace.version(), true, records, new Map(), ensureNodeJapaneseKanjiReader);
    const search = (query: string) => index.searchNodesStandalone({ type: "searchNodes", query, limit: 50 });
    deepStrictEqual(new Set(search("发布说明").map(({ node }) => node)), new Set([live.node, original.node]));
    deepStrictEqual(
      search("Release").map(({ node }) => node),
      [edited.node],
    );
    deepStrictEqual(search("旧稿"), []);
  } finally {
    index.close();
  }
}

function verifyJournalScenarios(workspace: Workspace): void {
  const date = "2025-03-12";
  const examples = [
    ["day", "日计划"],
    ["week", "周计划"],
    ["month", "月计划"],
    ["year", "年计划"],
  ] as const;
  for (const [granularity, template] of examples) {
    const [tag] = workspace.readJournalDefaultTags(granularity);
    const period = workspace.findJournalPart(date, granularity);
    ok(tag && period);
    strictEqual(title(workspace.readNodeHeader(tag).name), granularity);
    deepStrictEqual(
      workspace.readNodeHeader(period).tags.map(({ node }) => node),
      [tag],
    );
    ok(isProjected(child(workspace, period, template).node));
  }
}

function reviewRow(workspace: Workspace) {
  const row = workspace
    .readOutline(workspace.system.home)
    .rows.find(({ name }) => title(name).startsWith("桌面发布复核"));
  ok(row);
  return row;
}

function child(workspace: Workspace, parent: NodeAddress, name: string) {
  const row = workspace.readOutline(parent).rows.find((row) => title(row.name) === name);
  ok(row, `Missing seed row ${JSON.stringify(name)} under ${title(workspace.readNodeHeader(parent).name)}`);
  return row;
}

function title(name: readonly OutlineNameRun[]): string {
  return name.map((run) => run.text).join("");
}
