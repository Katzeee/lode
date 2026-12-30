// Purpose: Declares reference-aligned Move target toggling and within-workspace Move to / Move and leave reference commands.

import { addressKey, isCalendarMonthsNode, isSettingsStructuralNode, type OccurrenceAddress } from "@lode/core/client";
import { toast } from "@cairn/ui";
import { BookmarkMinus, BookmarkPlus, FolderInput, Share2 } from "lucide-react";
import { plainText } from "../workspace-helpers.ts";
import { singleTargetNode, type CommandContext, type CommandDefinition } from "./types.ts";

function movableOccurrences(ctx: CommandContext): readonly OccurrenceAddress[] {
  const rowCtx = ctx.target.rowContext;
  if (rowCtx === undefined || rowCtx.isTrashRoot) {
    return [];
  }
  const rows = rowCtx.topLevelRows ?? rowCtx.rows;
  if (rows.length === 0) {
    return [];
  }
  const lines: OccurrenceAddress[] = [];
  for (const row of rows) {
    if (
      row.line.kind === "tuple" ||
      row.line.kind === "settings" ||
      row.line.kind === "settingsSection" ||
      (typeof row.line.node === "string" && isSettingsStructuralNode(ctx.replica.system, row.line.node))
    ) {
      return [];
    }
    if (
      row.line.link === "original" &&
      (row.line.kind === "journal" ||
        row.line.kind === "journalPart" ||
        (typeof row.line.node === "string" && isCalendarMonthsNode(ctx.replica.system, row.line.node)))
    ) {
      return [];
    }
    lines.push({ parent: row.line.parent, node: row.line.node });
  }
  return lines;
}

function targetDisplayName(ctx: CommandContext): string {
  const node = singleTargetNode(ctx);
  if (node === undefined) {
    return ctx.t("nav.untitled");
  }
  if (ctx.target.nodes?.label !== undefined && ctx.target.nodes.label.trim() !== "") {
    return ctx.target.nodes.label.trim();
  }
  const header = ctx.meta?.headers[addressKey(node)];
  const raw = header === undefined ? "" : plainText(header.name).trim();
  return raw === "" ? ctx.t("nav.untitled") : raw;
}

export const MOVE_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "move.toggleTarget",
    group: "outline",
    placements: ["row-menu", "header-menu", "sidebar-menu", "command-line"],
    iconFor: (ctx) => (ctx.meta?.isMoveTarget ? BookmarkMinus : BookmarkPlus),
    label: (ctx) => (ctx.meta?.isMoveTarget ? "move.unsetTarget" : "move.setTarget"),
    when: (ctx) => singleTargetNode(ctx) !== undefined && ctx.meta?.canBeMoveTarget === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node === undefined) {
        return;
      }
      const isSaved = ctx.meta?.isMoveTarget === true;
      const label = targetDisplayName(ctx);
      void ctx.replica
        .dispatch(isSaved ? { kind: "removeMoveTarget", node } : { kind: "addMoveTarget", node })
        .then((changed) => {
          if (changed) {
            toast({
              title: isSaved ? ctx.t("move.removedTargetToast", label) : ctx.t("move.addedTargetToast", label),
            });
          }
        });
    },
  },
  {
    id: "move.to",
    group: "outline",
    placements: ["row-menu", "command-line"],
    icon: FolderInput,
    label: () => "move.moveTo",
    when: (ctx) => movableOccurrences(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const lines = movableOccurrences(ctx);
      if (lines.length > 0) {
        ctx.ui.openMoveTo(lines, false);
      }
    },
  },
  {
    id: "move.toAndLeaveReference",
    group: "outline",
    placements: ["row-menu", "command-line"],
    icon: Share2,
    label: () => "move.moveAndLeaveRef",
    when: (ctx) => movableOccurrences(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const lines = movableOccurrences(ctx);
      if (lines.length > 0) {
        ctx.ui.openMoveTo(lines, true);
      }
    },
  },
];
