// Purpose: Declares checkbox display, done-state toggle/cycle, and optional-field commands for capability-bearing targets.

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
import { singleOutlineRow, singleTargetNode, type CommandContext, type CommandDefinition } from "./types.ts";

function doneEligibleNodes(ctx: CommandContext): readonly NodeAddress[] {
  if (ctx.target.nodes?.editable !== true) {
    return [];
  }
  return ctx.target.rowContext !== undefined
    ? ctx.target.rowContext.rows.filter((row) => row.line.kind !== "tuple").map((row) => row.line.node)
    : ctx.target.nodes.addresses.filter(
        (node) =>
          node !== ctx.replica.system.schema &&
          node !== ctx.replica.system.library &&
          node !== ctx.replica.system.trash &&
          node !== ctx.replica.system.home,
      );
}

export const DONE_AND_FIELD_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "done.toggleShowCheckbox",
    group: "done",
    placements: ["command-line"],
    iconFor: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allShown = nodes.length > 0 && nodes.every((n) => ctx.replica.readDoneState(n).showCheckbox);
      return allShown ? Square : CheckSquare;
    },
    label: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allShown = nodes.length > 0 && nodes.every((n) => ctx.replica.readDoneState(n).showCheckbox);
      return allShown ? "done.hideCheckbox" : "done.showCheckbox";
    },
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
    placements: ["command-line"],
    shortcutId: "outline.cycleDone",
    iconFor: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allDone = nodes.length > 0 && nodes.every((n) => ctx.replica.readDoneState(n).isDone);
      return allDone ? Square : CheckSquare;
    },
    label: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allDone = nodes.length > 0 && nodes.every((n) => ctx.replica.readDoneState(n).isDone);
      return allDone ? "done.markNotDone" : "done.markDone";
    },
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
    label: () => "done.cycleState",
    when: (ctx) => doneEligibleNodes(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      if (nodes.length === 0) {
        return;
      }
      const rc = ctx.target.rowContext;
      if (
        ctx.replica.execute(cycleDoneState, nodes) &&
        rc?.singleRow !== undefined &&
        rc.caretRange !== undefined &&
        (ctx.target.selection?.selectedCount ?? 0) === 0
      ) {
        rc.restoreCaret(rc.singleRow.line.node, rc.caretRange, rc.singleRow.pathKey);
      }
    },
  },
  {
    id: "field.moveToOptional",
    group: "fields",
    placements: ["command-line"],
    icon: ArrowDownToLine,
    label: () => "optionalField.moveToOptional",
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return (
        ctx.target.nodes?.editable === true &&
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
    label: () => "optionalField.promoteToTemplate",
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return (
        ctx.target.nodes?.editable === true &&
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
    label: () => "optionalField.insert",
    when: (ctx) => {
      if (ctx.target.nodes?.editable !== true) {
        return false;
      }
      const row = singleOutlineRow(ctx);
      if (row !== undefined && row.line.kind === "tuple") {
        return false;
      }
      const host = singleTargetNode(ctx);
      return host !== undefined && ctx.replica.readAvailableOptionalFields(host).length > 0;
    },
    disabled: (ctx) => ctx.closing,
    subcommands: (ctx) => {
      const host = singleTargetNode(ctx);
      if (host === undefined) {
        return [];
      }
      return ctx.replica.readAvailableOptionalFields(host).map((entry) => {
        const rawName = plainText(ctx.replica.readNodeHeader(entry.field).name).trim();
        return {
          id: `field.insertOptional:${entry.field}`,
          frecencyKey: "field.insertOptional",
          label: { key: "optionalField.insert", render: (t) => rawName || t("nav.untitled") },
          icon: Plus,
          disabled: ctx.closing,
          run: () => void ctx.replica.execute(insertOptionalField, host, entry.field),
        };
      });
    },
  },
];
