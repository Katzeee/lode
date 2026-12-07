// Purpose: Builds a compact M2 acceptance workspace with the same commands clients use.

import assert from "node:assert/strict";
import {
  addJournalDefaultTag,
  addSupertagNoteTab,
  addSupertagSearchTab,
  addTag,
  convertToSupertag,
  create,
  createOptionalField,
  createSupertag,
  deleteOccurrence,
  editLineText,
  editText,
  findOrCreateJournalPart,
  insertReference,
  isProjected,
  publish,
  setAlias,
  setDone,
  setShowCheckbox,
  type JournalGranularity,
  type NodeId,
  type Workspace,
} from "@lode/core";

const journalTemplates = [
  ["day", "日计划"],
  ["week", "周计划"],
  ["month", "月计划"],
  ["year", "年计划"],
] as const satisfies readonly (readonly [JournalGranularity, string])[];

export function populateM2Seed(workspace: Workspace): readonly NodeId[] {
  const collapsed = populateOutline(workspace);
  populateCalendar(workspace);
  return collapsed;
}

function populateOutline(workspace: Workspace): readonly NodeId[] {
  const { home } = workspace.system;
  const task = workspace.execute(createSupertag, "任务");
  const checklist = createNamedNode(workspace, task, "清单");
  createNamedNode(workspace, checklist, "面包屑");
  createNamedNode(workspace, checklist, "圆点");
  createNamedNode(workspace, task, "备注");
  assert(workspace.execute(setShowCheckbox, task, true), "Could not enable task checkbox");
  assert(workspace.execute(createOptionalField, task, "负责人") !== undefined, "Could not create owner optional field");
  assert(workspace.execute(createOptionalField, task, "截止日期") !== undefined, "Could not create due optional field");
  assert(
    workspace.execute(addSupertagSearchTab, task, {
      name: "未完成任务",
      query: {
        type: "and",
        clauses: [
          { type: "supertag", tag: task },
          { type: "done", done: false },
        ],
      },
      viewType: "table",
    }) !== undefined,
    "Could not add open-tasks homepage tab",
  );
  const guideTab = workspace.execute(addSupertagNoteTab, task, "使用说明");
  assert(guideTab !== undefined, "Could not add task guide tab");
  createNamedNode(workspace, guideTab, "新任务可直接点击标题下方的「新建」按钮创建，按 Ctrl+Enter 快速切换完成状态。");

  const draft = createNamedNode(workspace, home, "草稿");
  const live = createNamedNode(workspace, home, "发布说明");
  const edited = workspace.execute(create, home);
  assert(edited !== undefined, "Could not create the edited example");
  assert(
    workspace.execute(editText, edited, [
      { insert: "桌面发布复核 · " },
      { insert: "Release candidate", attributes: { bold: true } },
      { insert: " · " },
      { insert: "键盘导航与中文输入", attributes: { italic: true } },
      { insert: " · " },
      { insert: "旧快捷键", attributes: { strike: true } },
      { insert: " → " },
      { insert: "Ctrl+K", attributes: { code: true } },
      { insert: " · Outline editing and search" },
    ]) !== undefined,
    "Could not format the edited example",
  );

  const interfaceTag = createNamedNode(workspace, home, "界面");
  assert(workspace.execute(convertToSupertag, [interfaceTag], home), "Could not convert the interface tag");
  createNamedNode(workspace, interfaceTag, "间距");
  assert(workspace.execute(publish, interfaceTag), "Could not publish the interface tag");
  assert(workspace.execute(addTag, [live, edited], task), "Could not apply the task tag");
  assert(workspace.execute(setDone, live, true), "Could not mark the live release notes task done");
  assert(workspace.execute(addTag, [edited], interfaceTag), "Could not apply the interface tag");

  const branch = workspace.readOutline(edited).rows.find((row) => row.name[0]?.text === "清单");
  assert(branch !== undefined && isProjected(branch.node), "The seed checklist projection is missing");
  const item = workspace.readOutline(branch.node).rows[0];
  assert(item !== undefined && isProjected(item.node), "The seed checklist item is missing");
  assert(
    workspace.execute(editLineText, item, [{ insert: "已查" }]) !== undefined,
    "Could not edit the seed projection",
  );

  const draftNotes = createNamedNode(workspace, draft, "发布说明");
  assert(workspace.execute(addTag, [draftNotes], interfaceTag), "Could not tag the draft notes");
  assert(workspace.execute(create, draft) !== undefined, "Could not create an empty paste destination");
  createBlockReference(workspace, live, draftNotes);
  createBlockReference(workspace, edited, draftNotes);
  assert(workspace.execute(setAlias, edited, draftNotes, "草稿链接"), "Could not set the seed reference alias");

  const obsolete = createNamedNode(workspace, draft, "旧稿");
  createNamedNode(workspace, obsolete, "附注");
  assert(workspace.execute(deleteOccurrence, { parent: draft, node: obsolete }), "Could not seed Trash");

  return [draft, edited, draftNotes, interfaceTag];
}

function populateCalendar(workspace: Workspace): void {
  for (const [granularity, title] of journalTemplates) {
    const tag = workspace.execute(createSupertag, granularity);
    createNamedNode(workspace, tag, title);
    assert(workspace.execute(addJournalDefaultTag, granularity, tag), `Could not set the default #${granularity} tag`);
  }
  // One date covers all four granularities and leaves Today to create the current note.
  const date = "2025-03-12";
  workspace.execute(findOrCreateJournalPart, date);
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
