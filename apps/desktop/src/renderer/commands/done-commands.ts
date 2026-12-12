// Purpose: Declares checkbox display, done-state toggle/cycle, and optional-field commands for single and multi-node targets.

import {
  cycleDoneState,
  insertOptionalField,
  isProjected,
  moveFieldToOptional,
  promoteOptionalFieldToTemplate,
  toggleDone,
  toggleShowCheckbox,
  type NodeAddress,
} from "@lode/core";
import { ArrowDownToLine, ArrowUpToLine, CheckSquare, Plus, Square } from "lucide-react";
import { plainText } from "../workspace-helpers.ts";
import {
  singleOutlineRow,
  targetNodeAddresses,
  targetOutlineRows,
  type CommandContext,
  type CommandDefinition,
} from "./types.ts";

function doneEligibleNodes(ctx: CommandContext): readonly NodeAddress[] {
  if (ctx.target.kind === "outline-rows") {
    if (ctx.target.isTrashRoot) {
      return [];
    }
    const rows = targetOutlineRows(ctx).filter((row) => row.line.kind !== "tuple");
    return rows.map((row) => row.line.node);
  }
  if (ctx.target.kind === "table-row") {
    return [ctx.target.node];
  }
  if (ctx.target.kind === "page-header") {
    const node = ctx.target.node;
    return node === ctx.replica.system.schema ||
      node === ctx.replica.system.library ||
      node === ctx.replica.system.trash ||
      node === ctx.replica.system.home
      ? []
      : [node];
  }
  return [];
}

export const DONE_AND_FIELD_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "done.toggleShowCheckbox",
    group: "done",
    placements: ["table-row-menu", "command-line"],
    iconFor: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allShown = nodes.length > 0 && nodes.every((n) => ctx.replica.readDoneState(n).showCheckbox);
      return allShown ? Square : CheckSquare;
    },
    label: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allShown = nodes.length > 0 && nodes.every((n) => ctx.replica.readDoneState(n).showCheckbox);
      return allShown ? ctx.t("done.hideCheckbox") : ctx.t("done.showCheckbox");
    },
    keywords: () => ["checkbox", "todo", "task", "show checkbox", "hide checkbox", "复选框", "待办"],
    when: (ctx) => doneEligibleNodes(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      if (nodes.length > 0) {
        ctx.replica.execute(toggleShowCheckbox, nodes);
      }
    },
  },
  {
    id: "done.toggleDone",
    group: "done",
    placements: ["table-row-menu", "command-line"],
    shortcutId: "outline.cycleDone",
    iconFor: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allDone = nodes.length > 0 && nodes.every((n) => ctx.replica.readDoneState(n).isDone);
      return allDone ? Square : CheckSquare;
    },
    label: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allDone = nodes.length > 0 && nodes.every((n) => ctx.replica.readDoneState(n).isDone);
      return allDone ? ctx.t("done.markNotDone") : ctx.t("done.markDone");
    },
    keywords: () => ["done", "complete", "check", "uncheck", "完成", "勾选"],
    when: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      return nodes.length > 0 && nodes.some((n) => ctx.replica.readDoneState(n).showCheckbox);
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      if (nodes.length > 0) {
        ctx.replica.execute(toggleDone, nodes);
      }
    },
  },
  {
    id: "outline.cycleDone",
    group: "done",
    placements: ["command-line"],
    shortcutId: "outline.cycleDone",
    icon: CheckSquare,
    label: (ctx) => ctx.t("done.cycleState"),
    keywords: () => ["cycle done", "toggle task", "mark done", "checkbox", "完成状态", "循环"],
    when: (ctx) => doneEligibleNodes(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      if (nodes.length === 0) {
        return;
      }
      if (
        ctx.replica.execute(cycleDoneState, nodes) &&
        ctx.target.kind === "outline-rows" &&
        ctx.target.selectedRows.length === 0 &&
        ctx.target.focusedRow !== undefined &&
        ctx.target.caretRange !== undefined
      ) {
        ctx.target.onRestoreCaret?.(
          ctx.target.focusedRow.line.node,
          ctx.target.caretRange,
          ctx.target.focusedRow.pathKey,
        );
      }
    },
  },
  {
    id: "field.moveToOptional",
    group: "fields",
    placements: ["command-line"],
    icon: ArrowDownToLine,
    label: (ctx) => ctx.t("optionalField.moveToOptional"),
    keywords: () => ["optional field", "move field", "可选字段"],
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return (
        ctx.target.kind === "outline-rows" &&
        !ctx.target.isTrashRoot &&
        row !== undefined &&
        row.line.kind === "tuple" &&
        !isProjected(row.line.node) &&
        ctx.replica.readNodeHeader(row.line.parent).isSupertag
      );
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined && !isProjected(row.line.node)) {
        ctx.replica.execute(moveFieldToOptional, row.line.parent, row.line.node);
      }
    },
  },
  {
    id: "field.promoteToTemplate",
    group: "fields",
    placements: ["command-line"],
    icon: ArrowUpToLine,
    label: (ctx) => ctx.t("optionalField.promoteToTemplate"),
    keywords: () => ["promote field", "template field", "optional field", "移至模板", "模板字段"],
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return (
        ctx.target.kind === "outline-rows" &&
        !ctx.target.isTrashRoot &&
        row !== undefined &&
        row.line.kind === "tuple" &&
        !isProjected(row.line.node) &&
        ctx.replica.readNodeHeader(row.line.parent).containerRole === "optionalFields"
      );
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row === undefined || isProjected(row.line.node)) {
        return;
      }
      const ownerTag = ctx.replica.readAncestors(row.line.parent)[0];
      if (ownerTag !== undefined) {
        ctx.replica.execute(promoteOptionalFieldToTemplate, ownerTag, row.line.node);
      }
    },
  },
  {
    id: "field.insertOptional",
    group: "fields",
    placements: ["command-line"],
    icon: Plus,
    label: (ctx) => ctx.t("optionalField.insert"),
    keywords: () => ["insert field", "optional field", "插入字段", "可选字段"],
    when: (ctx) => {
      if (ctx.target.kind === "outline-rows" && ctx.target.isTrashRoot) {
        return false;
      }
      const row = singleOutlineRow(ctx);
      if (row !== undefined && row.line.kind === "tuple") {
        return false;
      }
      const nodes = targetNodeAddresses(ctx);
      return nodes.length === 1 && ctx.replica.readAvailableOptionalFields(nodes[0]!).length > 0;
    },
    disabled: (ctx) => ctx.closing,
    subcommands: (ctx) => {
      const nodes = targetNodeAddresses(ctx);
      if (nodes.length !== 1) {
        return [];
      }
      const host = nodes[0]!;
      return ctx.replica.readAvailableOptionalFields(host).map((entry) => {
        const name = plainText(ctx.replica.readNodeHeader(entry.field).name).trim() || ctx.t("nav.untitled");
        return {
          id: `field.insertOptional:${entry.field}`,
          label: name,
          keywords: [name, "optional field", "field", "可选字段"],
          icon: Plus,
          disabled: ctx.closing,
          run: () => void ctx.replica.execute(insertOptionalField, host, entry.field),
        };
      });
    },
  },
];
