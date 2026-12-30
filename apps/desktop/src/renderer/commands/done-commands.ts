// Purpose: Declares checkbox display, done-state toggle/cycle, and optional-field commands for capability-bearing targets.

import {
  addressKey,
  isProjected,
  isSettingsStructuralNode,
  type EffectiveDoneState,
  type NodeAddress,
} from "@lode/core/client";
import { ArrowDownToLine, ArrowUpToLine, CheckSquare, Plus, Square } from "lucide-react";
import { plainText } from "../workspace-helpers.ts";
import { singleOutlineRow, singleTargetNode, type CommandContext, type CommandDefinition } from "./types.ts";

function doneEligibleNodes(ctx: CommandContext): readonly NodeAddress[] {
  if (ctx.target.nodes?.editable !== true) {
    return [];
  }
  return ctx.target.rowContext !== undefined
    ? ctx.target.rowContext.rows
        .filter(
          (row) =>
            row.line.kind !== "tuple" &&
            (typeof row.line.node !== "string" || !isSettingsStructuralNode(ctx.replica.system, row.line.node)),
        )
        .map((row) => row.line.node)
    : ctx.target.nodes.addresses.filter(
        (node) =>
          node !== ctx.replica.system.schema &&
          node !== ctx.replica.system.library &&
          node !== ctx.replica.system.trash &&
          node !== ctx.replica.system.home &&
          (typeof node !== "string" || !isSettingsStructuralNode(ctx.replica.system, node)),
      );
}

function doneStateFor(ctx: CommandContext, node: NodeAddress): Pick<EffectiveDoneState, "showCheckbox" | "isDone"> {
  const key = addressKey(node);
  const fromRow = ctx.target.rowContext?.rows.find((row) => addressKey(row.line.node) === key)?.rowState.doneState;
  return fromRow ?? ctx.meta?.doneStates[key] ?? { showCheckbox: false, isDone: false };
}

function availableOptionalForContext(ctx: CommandContext) {
  const row = singleOutlineRow(ctx);
  if (row !== undefined && row.rowState.availableOptional.length > 0) {
    return row.rowState.availableOptional.map((entry) => ({
      field: entry.field,
      rawName: plainText(entry.name).trim(),
    }));
  }
  return (ctx.meta?.availableOptionalFields ?? []).map((entry) => ({
    field: entry.field,
    rawName: plainText(entry.header.name).trim(),
  }));
}

export const DONE_AND_FIELD_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "done.toggleShowCheckbox",
    group: "done",
    placements: ["command-line"],
    iconFor: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allShown = nodes.length > 0 && nodes.every((n) => doneStateFor(ctx, n).showCheckbox);
      return allShown ? Square : CheckSquare;
    },
    label: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allShown = nodes.length > 0 && nodes.every((n) => doneStateFor(ctx, n).showCheckbox);
      return allShown ? "done.hideCheckbox" : "done.showCheckbox";
    },
    when: (ctx) => doneEligibleNodes(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      if (nodes.length > 0) {
        void ctx.replica.dispatch({ kind: "toggleShowCheckbox", nodes });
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
      const allDone = nodes.length > 0 && nodes.every((n) => doneStateFor(ctx, n).isDone);
      return allDone ? Square : CheckSquare;
    },
    label: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      const allDone = nodes.length > 0 && nodes.every((n) => doneStateFor(ctx, n).isDone);
      return allDone ? "done.markNotDone" : "done.markDone";
    },
    when: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      return nodes.length > 0 && nodes.some((n) => doneStateFor(ctx, n).showCheckbox);
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const nodes = doneEligibleNodes(ctx);
      if (nodes.length > 0) {
        void ctx.replica.dispatch({ kind: "toggleDone", nodes });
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
      const shouldRestore =
        rc?.singleRow !== undefined && rc.caretRange !== undefined && (ctx.target.selection?.selectedCount ?? 0) === 0;
      const singleRow = rc?.singleRow;
      const caretRange = rc?.caretRange;
      void ctx.replica.dispatch({ kind: "cycleDoneState", nodes }).then((changed) => {
        if (changed && shouldRestore && rc !== undefined && singleRow !== undefined && caretRange !== undefined) {
          rc.restoreCaret(singleRow.line.node, caretRange, singleRow.pathKey);
        }
      });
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
        ctx.meta?.parentHeader?.isSupertag === true
      );
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined && !isProjected(row.line.node)) {
        void ctx.replica.dispatch({
          kind: "moveFieldToOptional",
          supertag: row.line.parent,
          tuple: row.line.node,
        });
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
        ctx.meta?.parentHeader?.containerRole === "optionalFields"
      );
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row === undefined || isProjected(row.line.node)) {
        return;
      }
      const ownerTag = ctx.meta?.parentAncestors?.[0];
      if (ownerTag !== undefined) {
        void ctx.replica.dispatch({
          kind: "promoteOptionalFieldToTemplate",
          supertag: ownerTag,
          tuple: row.line.node,
        });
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
      return host !== undefined && availableOptionalForContext(ctx).length > 0;
    },
    disabled: (ctx) => ctx.closing,
    subcommands: (ctx) => {
      const host = singleTargetNode(ctx);
      if (host === undefined) {
        return [];
      }
      return availableOptionalForContext(ctx).map((entry) => ({
        id: `field.insertOptional:${entry.field}`,
        frecencyKey: "field.insertOptional",
        label: { key: "optionalField.insert", render: (t) => entry.rawName || t("nav.untitled") },
        icon: Plus,
        disabled: ctx.closing,
        run: () => void ctx.replica.dispatch({ kind: "insertOptionalField", host, field: entry.field }),
      }));
    },
  },
];
