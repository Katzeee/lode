// Purpose: Builds the M2 acceptance workspace with the same commands clients use.

import assert from "node:assert/strict";
import {
  addJournalDefaultTag,
  addTag,
  convertToSupertag,
  create,
  createSupertag,
  deleteOccurrence,
  editLineText,
  editText,
  findOrCreateJournalPart,
  insertReference,
  isProjected,
  publish,
  setAlias,
  type JournalGranularity,
  type NodeId,
  type Workspace,
} from "@lode/core";

const releaseWalkthrough = [
  "在 Home 确认短行标签跟在正文后面",
  "缩窄窗口，检查长标题和多个标签的换行",
  "点击行末空白，再继续编辑标题",
  "悬停标签，确认井号在原位切换为叉号",
  "用键盘聚焦标签并移除，再撤销",
  "从标题的右键菜单添加标签",
  "对照普通、着色及 Supertag 节点的圆点",
  "在 Supertags 找到发布后的定义",
  "打开定义，沿顶部面包屑返回 Home",
  "打开界面对齐的模板清单",
  "打开验收记录，找到已编辑的清单项",
  "修改模板中的面包屑检查项，再回到两个实例对照",
  "修改「检查清单」内的另一项，核对已物化的分支仍保留旧文字",
  "修改同级的「待确认的问题」，确认两个实例都更新",
  "在多标签实例中移除一个标签，并撤销",
  "查看今日笔记里的每日计划",
  "从日期页切换到上一个和下一个周期",
  "打开验收资料，找到设计笔记的别名",
  "在交接清单中找到不带别名的同一个引用",
  "修改原件标题，再核对两处引用",
  "移除别名并还原，核对显示的名称",
  "从引用的圆点跳转到原件",
  "将引用转为原件，查看旧位置的圆点和缩进线",
  "移除旧引用，确认原件的子项还在",
  "将复制的引用粘贴到验收资料中的空行",
  "复制另一个节点的引用，粘贴到有文字的行上",
  "按英文关键字搜索设计笔记并跳转",
  "搜索中文词「复核」，用方向键切换结果",
  "分别打开两个同名的发布说明，核对面包屑",
  "新建一个有独特标题的节点，立即搜索它",
  "从回收站打开已删除的文档，查看其子项",
  "恢复文档后，再用快速搜索找到它",
  "退出并重开同一工作区，核对更改已保存",
] as const;

const journalTemplates = [
  ["day", "每日计划"],
  ["week", "本周重点"],
  ["month", "本月回顾"],
  ["year", "年度目标"],
] as const satisfies readonly (readonly [JournalGranularity, string])[];

export function populateM2Seed(workspace: Workspace): void {
  const liveTask = populateTaskScenarios(workspace);
  populateReleaseScenarios(workspace, liveTask);
  populateJournalScenarios(workspace);
}

function populateTaskScenarios(workspace: Workspace): NodeId {
  const { home } = workspace.system;
  const task = workspace.execute(createSupertag, "任务");
  const checklist = createNamedNode(workspace, task, "检查清单");
  const breadcrumbCheck = "核对顶部面包屑";
  createNamedNode(workspace, checklist, breadcrumbCheck);
  createNamedNode(workspace, checklist, "核对标题与正文间距");
  createNamedNode(workspace, task, "待确认的问题");

  createNamedNode(workspace, home, "桌面验收");
  const projected = createNamedNode(workspace, home, "界面对齐");
  const edited = createNamedNode(workspace, home, "验收记录");
  const review = createNamedNode(
    workspace,
    home,
    "发布前复核 · Release checklist｜在窄窗口中检查中英文混排的长标题、标签换行与圆点对齐，再逐一打开同名的发布说明确认各自的归属",
  );
  const interfaceTag = createNamedNode(workspace, home, "界面复核");
  assert(workspace.execute(convertToSupertag, [interfaceTag], home), "Could not convert the interface tag");
  createNamedNode(workspace, interfaceTag, "复核窗口尺寸");
  assert(workspace.execute(publish, interfaceTag), "Could not publish the interface tag");
  assert(workspace.execute(addTag, [projected, edited, review], task), "Could not apply the task tag");
  assert(workspace.execute(addTag, [review], interfaceTag), "Could not apply the interface tag");

  const branch = workspace.readOutline(edited).rows[0];
  assert(branch !== undefined && isProjected(branch.node), "The seed checklist projection is missing");
  const row = workspace.readOutline(branch.node).rows[0];
  assert(row !== undefined && isProjected(row.node), "The seed checklist item is missing");
  assert(
    workspace.execute(editLineText, row, [{ delete: breadcrumbCheck.length }, { insert: "已在窄窗口核对面包屑" }]) !==
      undefined,
    "Could not edit the seed template projection",
  );
  return projected;
}

function populateReleaseScenarios(workspace: Workspace, liveTask: NodeId): void {
  const { home } = workspace.system;
  const references = createNamedNode(workspace, home, "验收资料");
  const releases = createNamedNode(workspace, home, "交付记录");
  const design = createNamedNode(workspace, releases, "设计交付");
  const original = createNamedNode(workspace, design, "Design Notes");
  const note = workspace.execute(create, original);
  assert(note !== undefined, "Could not create the design notes example");
  assert(
    workspace.execute(editText, note, [
      { insert: "走查重点", attributes: { bold: true } },
      { insert: " · Keyboard navigation / " },
      { insert: "Ctrl+K", attributes: { code: true } },
      { insert: " · 中文输入 😊" },
    ]) !== undefined,
    "Could not format the design notes example",
  );
  createNamedNode(workspace, createNamedNode(workspace, design, "发布说明"), "定稿 · Desktop 0.1 release");

  const drafts = createNamedNode(workspace, releases, "草稿区");
  createNamedNode(workspace, createNamedNode(workspace, drafts, "发布说明"), "草稿 · 还在整理截图");
  const obsolete = createNamedNode(workspace, drafts, "旧版发布说明");
  createNamedNode(workspace, obsolete, "保留的旧版截图清单");
  assert(
    workspace.execute(deleteOccurrence, { parent: drafts, node: obsolete }),
    "Could not move the old draft to Trash",
  );

  const handoff = createNamedNode(workspace, releases, "交接清单");
  createBlockReference(workspace, handoff, original);
  createBlockReference(workspace, references, original);
  assert(workspace.execute(setAlias, references, original, "设计参考"), "Could not set the design notes alias");
  createBlockReference(workspace, references, liveTask);
  assert(workspace.execute(create, references) !== undefined, "Could not create an empty reference paste destination");
  createNamedNode(workspace, references, "补充资料");

  const walkthrough = createNamedNode(workspace, releases, "发布走查");
  for (const item of releaseWalkthrough) {
    createNamedNode(workspace, walkthrough, item);
  }
}

function populateJournalScenarios(workspace: Workspace): void {
  for (const [granularity, title] of journalTemplates) {
    const tag = workspace.execute(createSupertag, granularity);
    const template = createNamedNode(workspace, tag, title);
    if (granularity === "day") {
      createNamedNode(workspace, template, "安排今天的复核");
    }
    assert(workspace.execute(addJournalDefaultTag, granularity, tag), `Could not set the default #${granularity} tag`);
  }
  // Keep a dated example in Calendar and let Today create the current note through the normal UI.
  const date = "2025-03-12";
  const archivedDay = workspace.execute(findOrCreateJournalPart, date);
  createNamedNode(workspace, archivedDay, "归档 · 首次桌面走查");
  workspace.execute(findOrCreateJournalPart, date, "month");
}

function createBlockReference(workspace: Workspace, parent: NodeId, node: NodeId): void {
  assert(
    workspace.execute(insertReference, { workspace: workspace.version().id, node }, { kind: "insert", parent }) !==
      undefined,
    `Could not insert a block reference for ${node}`,
  );
}

function createNamedNode(workspace: Workspace, parent: NodeId, name: string): NodeId {
  const node = workspace.execute(create, parent);
  assert(node !== undefined, `Could not create seed node ${name}`);
  assert(workspace.execute(editText, node, [{ insert: name }]) !== undefined, `Could not name seed node ${name}`);
  return node;
}
