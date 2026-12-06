// Purpose: Guards seed selection and the M2 scenarios after the daemon has saved and closed each copy.

import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { editText, isProjected, Workspace, type NodeAddress, type OutlineNameRun } from "@lode/core";
import { latestSnapshot } from "@lode/store/snapshot";
import { seedWorkspace } from "./dev-seed.ts";
import { SearchIndex } from "./search-index.ts";

test("the development seed reopens the current copy and starts a distinct workspace on request", async () => {
  const root = await mkdtemp(join(tmpdir(), "lode-test-seed-"));
  try {
    const original = await seedWorkspace(root);
    strictEqual(await seedWorkspace(root), original);
    const initial = latestSnapshot(original);
    const workspace = Workspace.open(initial.snapshot, 2n);
    try {
      verifyTemplateScenarios(workspace);
      verifyReleaseScenarios(workspace);
      verifyJournalScenarios(workspace);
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

function verifyTemplateScenarios(workspace: Workspace): void {
  const { home, schema } = workspace.system;
  const live = child(workspace, home, "界面对齐");
  const edited = child(workspace, home, "验收记录");
  const definition = child(workspace, schema, "任务");
  const published = child(workspace, schema, "界面复核");
  const publishedReference = child(workspace, home, "界面复核");
  deepStrictEqual([published.isSupertag, published.link], [true, "original"]);
  deepStrictEqual([publishedReference.node, publishedReference.link], [published.node, "reference"]);
  const review = workspace.readOutline(home).rows.find((row) => title(row.name).startsWith("发布前复核 ·"));
  ok(review);
  deepStrictEqual(
    review.tags.map((tag) => tag.node),
    [definition.node, published.node],
  );
  child(workspace, review.node, "复核窗口尺寸");

  const sourceBranch = child(workspace, definition.node, "检查清单");
  const liveBranch = child(workspace, live.node, "检查清单");
  const editedBranch = child(workspace, edited.node, "检查清单");
  const liveItem = child(workspace, liveBranch.node, "核对顶部面包屑");
  const editedItem = child(workspace, editedBranch.node, "已在窄窗口核对面包屑");
  ok(isProjected(liveItem.node));
  ok(!isProjected(editedItem.node));
  const sourceItem = child(workspace, sourceBranch.node, "核对顶部面包屑");
  const sourceSibling = child(workspace, sourceBranch.node, "核对标题与正文间距");
  const separateBranch = child(workspace, definition.node, "待确认的问题");
  workspace.execute(editText, sourceItem.node, [{ insert: "重新" }]);
  workspace.execute(editText, sourceSibling.node, [{ insert: "重新" }]);
  workspace.execute(editText, separateBranch.node, [{ insert: "重新整理" }]);
  child(workspace, liveBranch.node, "重新核对顶部面包屑");
  child(workspace, liveBranch.node, "重新核对标题与正文间距");
  child(workspace, editedBranch.node, "已在窄窗口核对面包屑");
  child(workspace, editedBranch.node, "核对标题与正文间距");
  child(workspace, live.node, "重新整理待确认的问题");
  child(workspace, edited.node, "重新整理待确认的问题");
}

function verifyReleaseScenarios(workspace: Workspace): void {
  const { home, trash } = workspace.system;
  const releases = child(workspace, home, "交付记录");
  const design = child(workspace, releases.node, "设计交付");
  const draft = child(workspace, releases.node, "草稿区");
  const handoff = child(workspace, releases.node, "交接清单");
  const original = child(workspace, design.node, "Design Notes");
  const plain = child(workspace, handoff.node, "Design Notes");
  const references = child(workspace, home, "验收资料");
  const alias = child(workspace, references.node, "设计参考");
  const tagged = child(workspace, references.node, "界面对齐");
  const trashed = child(workspace, trash, "旧版发布说明");
  deepStrictEqual([original.link, original.hasChildren], ["original", true]);
  deepStrictEqual([plain.node, plain.link, plain.hasAlias], [original.node, "reference", false]);
  deepStrictEqual([alias.node, alias.link, alias.hasAlias], [original.node, "reference", true]);
  deepStrictEqual([tagged.link, tagged.tags.map((tag) => title(tag.name))], ["reference", ["任务"]]);
  child(workspace, references.node, "");
  child(workspace, trashed.node, "保留的旧版截图清单");

  const index = new SearchIndex(":memory:");
  try {
    index.advance(workspace);
    const search = (query: string) => index.search(workspace, { type: "searchNodes", query, limit: 50 });
    const releaseNotes = [
      child(workspace, design.node, "发布说明").node,
      child(workspace, draft.node, "发布说明").node,
    ];
    deepStrictEqual(
      new Set(
        search("发布说明")
          .filter((entry) => entry.name === "发布说明")
          .map(({ node }) => node),
      ),
      new Set(releaseNotes),
    );
    deepStrictEqual(
      search("Design")
        .filter((entry) => entry.name === "Design Notes")
        .map(({ node }) => node),
      [original.node],
    );
    deepStrictEqual(search("旧版发布说明"), []);
  } finally {
    index.close();
  }
}

function verifyJournalScenarios(workspace: Workspace): void {
  const date = "2025-03-12";
  const examples = [
    ["day", "每日计划"],
    ["week", "本周重点"],
    ["month", "本月回顾"],
    ["year", "年度目标"],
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

function child(workspace: Workspace, parent: NodeAddress, name: string) {
  const row = workspace.readOutline(parent).rows.find((row) => title(row.name) === name);
  ok(row, `Missing seed row ${JSON.stringify(name)} under ${title(workspace.readNodeHeader(parent).name)}`);
  return row;
}

function title(name: readonly OutlineNameRun[]): string {
  return name.map((run) => run.text).join("");
}
