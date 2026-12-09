// Purpose: Populates a companion multi-editor shared workspace seed (`editors >= 2`) for testing personal view drafts, Save for everyone, Discard, and multi-tag bullets.

import assert from "node:assert/strict";
import {
  addSupertagSearchTab,
  addTag,
  addWorkspaceEditor,
  create,
  createOptionalField,
  createSupertag,
  editText,
  insertOptionalField,
  setShowCheckbox,
  setViewColumns,
  setViewSort,
  type NodeId,
  type Workspace,
} from "@lode/core";

export function populateSharedTeamSeed(workspace: Workspace): void {
  const { home } = workspace.system;
  assert(workspace.execute(addWorkspaceEditor, "local"), "Could not add local editor");
  assert(workspace.execute(addWorkspaceEditor, "teammate"), "Could not add teammate editor");

  const requirement = workspace.execute(createSupertag, "需求");
  assert(workspace.execute(setShowCheckbox, requirement, true), "Could not enable requirement checkbox");
  const ownerField = workspace.execute(createOptionalField, requirement, "负责人");
  const priorityField = workspace.execute(createOptionalField, requirement, "优先级");
  assert(ownerField && priorityField, "Could not create requirement optional fields");

  const urgent = workspace.execute(createSupertag, "紧急");
  const design = workspace.execute(createSupertag, "设计");

  const defaultTab = workspace.readSupertagHomepage(requirement)?.entries[0]?.node;
  if (defaultTab !== undefined) {
    workspace.execute(setViewColumns, defaultTab, [ownerField.field, priorityField.field]);
    // Pre-seed a personal view override for "local" so Personal View controls are immediately testable.
    assert(
      workspace.execute(setViewSort, defaultTab, [{ field: { type: "name" }, direction: "asc" }], "local"),
      "Could not seed personal view override",
    );
  }
  assert(
    workspace.execute(addSupertagSearchTab, requirement, {
      name: "需求大纲（共享默认）",
      clauses: [{ type: "supertag", tag: requirement }],
      viewType: "outline",
    }) !== undefined,
    "Could not add shared outline homepage tab",
  );

  const backlog = createNamedNode(workspace, home, "团队需求池");
  const itemA = createNamedNode(workspace, backlog, "多人协作视图草稿与发布流程");
  const itemB = createNamedNode(workspace, backlog, "多标签多色圆点与表格紧凑标签对齐");
  const itemC = createNamedNode(workspace, backlog, "跨面板分屏浏览交互规范");
  assert(workspace.execute(addTag, [itemA, itemB, itemC], requirement), "Could not tag shared requirements");
  assert(workspace.execute(addTag, [itemA], urgent), "Could not add urgent tag");
  assert(workspace.execute(addTag, [itemB], urgent), "Could not add second tag to itemB");
  assert(workspace.execute(addTag, [itemB], design), "Could not add third tag to itemB");
  setOptionalFieldText(workspace, itemA, ownerField.field, "Kei");
  setOptionalFieldText(workspace, itemA, priorityField.field, "P0");
  setOptionalFieldText(workspace, itemB, ownerField.field, "Alice");
  setOptionalFieldText(workspace, itemB, priorityField.field, "P1");
  setOptionalFieldText(workspace, itemC, ownerField.field, "Bob");
  setOptionalFieldText(workspace, itemC, priorityField.field, "P2");
  createNamedNode(workspace, itemA, "单人工作区直写共享默认；2 人及以上协作工作区自动创建个人视图草稿");
}

function setOptionalFieldText(workspace: Workspace, host: NodeId, field: NodeId, text: string): void {
  const tuple = workspace.execute(insertOptionalField, host, field);
  assert(tuple !== undefined, `Could not insert optional field ${field}`);
  const slot = workspace.readOutline(tuple).rows[0]?.node;
  assert(slot !== undefined, `Missing value slot for optional field ${field}`);
  assert(workspace.execute(editText, slot, [{ insert: text }]) !== undefined, `Could not write field text ${text}`);
}

function createNamedNode(workspace: Workspace, parent: NodeId, name: string): NodeId {
  const node = workspace.execute(create, parent);
  assert(node !== undefined, `Could not create seed node ${name}`);
  assert(workspace.execute(editText, node, [{ insert: name }]) !== undefined, `Could not name seed node ${name}`);
  return node;
}
