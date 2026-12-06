// Purpose: Builds the M2 acceptance scenarios with the same workspace commands clients use.

import assert from "node:assert/strict";
import {
  addJournalDefaultTag,
  addTag,
  create,
  createSupertag,
  editLineText,
  editText,
  insertReference,
  isProjected,
  setAlias,
  type NodeId,
  type Workspace,
} from "@lode/core";

export function populateM2Seed(workspace: Workspace): void {
  const { home } = workspace.system;

  const task = workspace.execute(createSupertag, "任务");
  const checklist = "检查清单";
  createNamedNode(workspace, task, checklist);
  const projected = createNamedNode(workspace, home, "界面对齐");
  const edited = createNamedNode(workspace, home, "验收记录");
  assert(workspace.execute(addTag, [projected, edited], task), "Could not apply the task tag to the seed instances");

  const row = workspace.readOutline(edited).rows[0];
  assert(row !== undefined && isProjected(row.node), "The seed template child is missing");
  assert(
    workspace.execute(editLineText, row, [{ delete: checklist.length }, { insert: "本地检查清单" }]) !== undefined,
    "Could not edit the seed template projection",
  );

  const original = createNamedNode(workspace, home, "Design Notes");
  const references = createNamedNode(workspace, home, "验收资料");
  assert(
    workspace.execute(
      insertReference,
      { workspace: workspace.version().id, node: original },
      { kind: "insert", parent: references },
    ) !== undefined,
    "Could not insert a block reference in the seed workspace",
  );
  assert(workspace.execute(setAlias, references, original, "设计参考"), "Could not set the seed block reference alias");

  const day = workspace.execute(createSupertag, "day");
  createNamedNode(workspace, day, "每日计划");
  assert(workspace.execute(addJournalDefaultTag, "day", day), "Could not set the seed calendar's default tag");
}

function createNamedNode(workspace: Workspace, parent: NodeId, name: string): NodeId {
  const node = workspace.execute(create, parent);
  assert(node !== undefined, `Could not create seed node ${name}`);
  assert(workspace.execute(editText, node, [{ insert: name }]) !== undefined, `Could not name seed node ${name}`);
  return node;
}
