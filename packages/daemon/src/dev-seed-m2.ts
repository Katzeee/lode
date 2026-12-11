// Purpose: Builds a rich acceptance workspace covering M2/M3 scenarios (supertag templates, optional fields, done-state mappings, multi-view homepages, expandable tables, nested inline tables, references, aliases, live search, trash, and calendar).

import assert from "node:assert/strict";
import {
  addFieldOption,
  addJournalDefaultTag,
  addSupertagSearchTab,
  addTag,
  addWorkspaceArea,
  configureField,
  convertToSearch,
  convertToSupertag,
  create,
  createOptionalField,
  createSupertag,
  deleteOccurrence,
  editLineText,
  editText,
  enterReference,
  findOrCreateJournalPart,
  insertOptionalField,
  insertReference,
  isProjected,
  publish,
  setAlias,
  setDateValue,
  setDone,
  setDoneStateMapping,
  setShowCheckbox,
  setViewColumns,
  setViewType,
  type DocId,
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

export function populateM2Seed(
  workspace: Workspace,
  options?: Readonly<{ extraWorkspaceIds?: readonly DocId[] }>,
): readonly (readonly NodeId[])[] {
  const expandedPaths = populateOutline(workspace);
  populateCalendar(workspace);
  for (const extraId of options?.extraWorkspaceIds ?? []) {
    workspace.execute(addWorkspaceArea, extraId);
  }
  return expandedPaths;
}

function populateOutline(workspace: Workspace): readonly (readonly NodeId[])[] {
  const { home } = workspace.system;
  const task = workspace.execute(createSupertag, "任务");
  const checklist = createNamedNode(workspace, task, "清单");
  createNamedNode(workspace, checklist, "面包屑");
  createNamedNode(workspace, checklist, "圆点");
  createNamedNode(workspace, task, "备注");
  assert(workspace.execute(setShowCheckbox, task, true), "Could not enable task checkbox");

  const ownerField = workspace.execute(createOptionalField, task, "负责人");
  assert(ownerField !== undefined, "Could not create owner optional field");
  const dueField = workspace.execute(createOptionalField, task, "截止日期");
  assert(dueField !== undefined, "Could not create due optional field");
  const statusField = workspace.execute(createOptionalField, task, "状态");
  assert(statusField !== undefined, "Could not create status optional field");

  const openTasksTab = workspace.execute(addSupertagSearchTab, task, {
    name: "未完成任务",
    clauses: [
      { type: "supertag", tag: task },
      { type: "done", done: false },
    ],
    viewType: "table",
  });
  assert(openTasksTab !== undefined, "Could not add open-tasks homepage tab");
  assert(
    workspace.execute(addSupertagSearchTab, task, {
      name: "任务大纲",
      clauses: [{ type: "supertag", tag: task }],
      viewType: "outline",
    }) !== undefined,
    "Could not add task outline homepage tab",
  );

  const defaultTaskTab = workspace.readSupertagHomepage(task)?.entries[0]?.node;
  if (defaultTaskTab !== undefined) {
    workspace.execute(setViewColumns, defaultTaskTab, [ownerField.field, statusField.field, dueField.field]);
  }
  workspace.execute(setViewColumns, openTasksTab, [ownerField.field, statusField.field, dueField.field]);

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

  const showcasePaths = populateShowcase(workspace, {
    task,
    interfaceTag,
    ownerField: ownerField.field,
    dueField: dueField.field,
    statusField: statusField.field,
  });

  return [[home, live], ...showcasePaths];
}

function populateShowcase(
  workspace: Workspace,
  taskMeta: Readonly<{
    task: NodeId;
    interfaceTag: NodeId;
    ownerField: NodeId;
    dueField: NodeId;
    statusField: NodeId;
  }>,
): readonly (readonly NodeId[])[] {
  const { home } = workspace.system;

  // 1. #人物 supertag: mirrors multi-column table + expandable non-column fields + nested inline table inside a row.
  const person = workspace.execute(createSupertag, "人物");
  const roleField = workspace.execute(createOptionalField, person, "角色");
  const teamField = workspace.execute(createOptionalField, person, "团队");
  const emailField = workspace.execute(createOptionalField, person, "邮箱");
  assert(roleField && teamField && emailField, "Could not create person optional fields");
  assert(
    workspace.execute(configureField, emailField.field, { dataType: "email" }),
    "Could not configure email field type",
  );
  assert(
    workspace.execute(configureField, taskMeta.ownerField, { dataType: "instance", sourceSupertag: person }),
    "Could not configure owner instance field",
  );
  assert(
    workspace.execute(configureField, taskMeta.dueField, { dataType: "date" }),
    "Could not configure due date field",
  );
  assert(
    workspace.execute(configureField, taskMeta.statusField, { dataType: "options" }),
    "Could not configure status options field",
  );
  const defaultPersonTab = workspace.readSupertagHomepage(person)?.entries[0]?.node;
  if (defaultPersonTab !== undefined) {
    workspace.execute(setViewColumns, defaultPersonTab, [roleField.field, teamField.field]);
  }
  assert(
    workspace.execute(addSupertagSearchTab, person, {
      name: "人物大纲",
      clauses: [{ type: "supertag", tag: person }],
      viewType: "outline",
    }) !== undefined,
    "Could not add person outline homepage tab",
  );

  const showcase = createNamedNode(workspace, home, "阶段三状态演示");
  const statusTodo = workspace.execute(addFieldOption, taskMeta.statusField, "待办");
  const statusDoing = workspace.execute(addFieldOption, taskMeta.statusField, "进行中");
  const statusDone = workspace.execute(addFieldOption, taskMeta.statusField, "已完成");
  assert(statusTodo && statusDoing && statusDone, "Could not create predetermined status options");
  assert(
    workspace.execute(setDoneStateMapping, taskMeta.task, {
      checked: [{ field: taskMeta.statusField, action: "setValues", values: [statusDone] }],
      unchecked: [{ field: taskMeta.statusField, action: "setValues", values: [statusTodo] }],
    }),
    "Could not configure task done-state mapping",
  );
  const teamGroup = createNamedNode(workspace, showcase, "成员目录");
  const alice = createNamedNode(workspace, teamGroup, "Alice");
  const bob = createNamedNode(workspace, teamGroup, "Bob");
  assert(workspace.execute(addTag, [alice, bob], person), "Could not tag seed people");
  setOptionalFieldText(workspace, alice, roleField.field, "核心架构师");
  setOptionalFieldText(workspace, alice, teamField.field, "桌面客户端");
  setOptionalFieldText(workspace, alice, emailField.field, "alice@lode.dev");
  const aliceModules = createNamedNode(workspace, alice, "负责模块");
  createNamedNode(workspace, aliceModules, "大纲与表格同源节点");
  createNamedNode(workspace, aliceModules, "CRDT 并发收敛");
  assert(workspace.execute(setViewType, aliceModules, "table"), "Could not switch Alice modules to table");

  setOptionalFieldText(workspace, bob, roleField.field, "交互设计师");
  setOptionalFieldText(workspace, bob, emailField.field, "bob@lode.dev");
  createNamedNode(workspace, bob, "待评审：表格展开视觉层次与快捷键");

  // 2. Enriched #任务 instances showing reference field values, done-mapped status, empty optional cells, and nested table inside a task row.
  const taskBoard = createNamedNode(workspace, showcase, "任务样例");
  const unifyTask = createNamedNode(workspace, taskBoard, "统一表格与大纲节点渲染");
  const seedTask = createNamedNode(workspace, taskBoard, "补充多状态演示数据");
  const fieldTask = createNamedNode(workspace, taskBoard, "调研 Field 节点演进路线");
  assert(workspace.execute(addTag, [unifyTask, seedTask, fieldTask], taskMeta.task), "Could not tag showcase tasks");
  assert(workspace.execute(addTag, [unifyTask], taskMeta.interfaceTag), "Could not apply multi-tag to unifyTask");
  setOptionalFieldReference(workspace, unifyTask, taskMeta.ownerField, alice);
  setOptionalFieldReference(workspace, unifyTask, taskMeta.statusField, statusDoing);
  setOptionalFieldDate(workspace, unifyTask, taskMeta.dueField, "2026-04-15");
  const subTasks = createNamedNode(workspace, unifyTask, "子任务拆解");
  createNamedNode(workspace, subTasks, "Table 第一列直接复用 OutlineRow");
  createNamedNode(workspace, subTasks, "展开行自动过滤已展示的列字段");
  assert(workspace.execute(setViewType, subTasks, "table"), "Could not switch task sub-items to table");

  setOptionalFieldReference(workspace, seedTask, taskMeta.ownerField, bob);
  setOptionalFieldDate(workspace, seedTask, taskMeta.dueField, "2026-04-12");
  createNamedNode(workspace, seedTask, "覆盖复选框三态、字段映射、内联表格与搜索节点");
  assert(workspace.execute(setDone, seedTask, true), "Could not mark seed task done");

  // 3. Inline Table directly inside the Home outline with all 3 checkbox states (none / unchecked / checked).
  const milestoneTable = createNamedNode(workspace, showcase, "里程碑检查表");
  createNamedNode(workspace, milestoneTable, "普通节点（无复选框）");
  const manualTodo = createNamedNode(workspace, milestoneTable, "手动复选框（未完成）");
  assert(workspace.execute(setShowCheckbox, manualTodo, true), "Could not enable manual checkbox");
  const manualDone = createNamedNode(workspace, milestoneTable, "手动复选框（已完成）");
  assert(workspace.execute(setShowCheckbox, manualDone, true), "Could not enable manual done checkbox");
  assert(workspace.execute(setDone, manualDone, true), "Could not mark manual checkbox done");
  assert(workspace.execute(setViewType, milestoneTable, "table"), "Could not switch milestone node to table");

  // 4. Inline Live Search node right inside the Home outline (shows search bullet and expandable live hits).
  const inlineSearch = createNamedNode(workspace, showcase, "未完成 #任务（内联搜索）");
  assert(
    workspace.execute(
      convertToSearch,
      { parent: showcase, node: inlineSearch },
      [
        { type: "supertag", tag: taskMeta.task },
        { type: "done", done: false },
      ],
      "未完成 #任务（内联搜索）",
    ) !== undefined,
    "Could not convert showcase node to inline search",
  );
  return [
    [home, showcase],
    [home, showcase, taskBoard],
  ];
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

function setOptionalFieldText(workspace: Workspace, host: NodeId, field: NodeId, text: string): void {
  const tuple = workspace.execute(insertOptionalField, host, field);
  assert(tuple !== undefined, `Could not insert optional field ${field}`);
  const slot = workspace.readOutline(tuple).rows[0]?.node;
  assert(slot !== undefined, `Missing value slot for optional field ${field}`);
  assert(workspace.execute(editText, slot, [{ insert: text }]) !== undefined, `Could not write field text ${text}`);
}

function setOptionalFieldDate(workspace: Workspace, host: NodeId, field: NodeId, isoDate: string): void {
  const tuple = workspace.execute(insertOptionalField, host, field);
  assert(tuple !== undefined, `Could not insert optional field ${field}`);
  const slot = workspace.readOutline(tuple).rows[0]?.node;
  assert(slot !== undefined, `Missing value slot for optional field ${field}`);
  assert(workspace.execute(setDateValue, slot, isoDate) !== undefined, `Could not write field date ${isoDate}`);
}

function setOptionalFieldReference(workspace: Workspace, host: NodeId, field: NodeId, target: NodeId): void {
  const tuple = workspace.execute(insertOptionalField, host, field);
  assert(tuple !== undefined, `Could not insert optional field ${field}`);
  const slot = workspace.readOutline(tuple).rows[0]?.node;
  assert(slot !== undefined, `Missing value slot for optional field ${field}`);
  assert(
    workspace.execute(enterReference, { parent: tuple, node: slot }, target, "pick") !== undefined,
    `Could not pick reference ${target}`,
  );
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
