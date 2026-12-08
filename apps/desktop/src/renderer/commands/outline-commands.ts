// Purpose: Declares structural outline, multi-selection, Escape, Trash restoration, and Undo/Redo commands.

import { deleteOccurrence, move } from "@lode/core";
import {
  ArrowDown,
  ArrowUp,
  CheckCheck,
  IndentDecrease,
  IndentIncrease,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  Unlink,
  X,
} from "lucide-react";
import { singleOutlineRow, targetTopLevelOutlineRows, type CommandDefinition } from "./types.ts";

export const OUTLINE_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "outline.selectAll",
    group: "selection",
    placements: ["command-line"],
    shortcutId: "outline.selectAll",
    icon: CheckCheck,
    label: (ctx) => ctx.t("outline.selectAll"),
    keywords: () => ["select all", "全选"],
    when: (ctx) => ctx.target.kind === "outline-rows" && ctx.target.onSelectAll !== undefined,
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        ctx.target.onSelectAll?.();
      }
    },
  },
  {
    id: "outline.clearSelection",
    group: "selection",
    placements: ["command-line", "row-menu"],
    shortcutId: "outline.escape",
    icon: X,
    label: (ctx) => ctx.t("outline.clearSelection"),
    keywords: () => ["unselect", "clear selection", "deselect", "取消选择", "清除选区"],
    when: (ctx) =>
      ctx.target.kind === "outline-rows" &&
      ctx.target.selectedRows.length > 0 &&
      ctx.target.onClearSelection !== undefined,
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        ctx.target.onClearSelection?.();
      }
    },
  },
  {
    id: "outline.escape",
    group: "selection",
    placements: [],
    shortcutId: "outline.escape",
    label: (ctx) => ctx.t("outline.clearSelection"),
    when: (ctx) =>
      ctx.target.kind === "outline-rows" && (ctx.target.selectedRows.length > 0 || ctx.target.focusedRow !== undefined),
    run: (ctx) => {
      if (ctx.target.kind !== "outline-rows") {
        return;
      }
      if (ctx.target.selectedRows.length > 0) {
        ctx.target.onClearSelection?.();
      } else if (ctx.target.focusedRow !== undefined) {
        ctx.target.onSelectSingle?.(ctx.target.focusedRow.pathKey);
      }
    },
  },
  {
    id: "outline.indent",
    group: "outline",
    placements: ["command-line", "row-menu"],
    shortcutId: "outline.indent",
    icon: IndentIncrease,
    label: (ctx) => ctx.t("outline.indent"),
    keywords: () => ["indent", "nest", "tab", "缩进"],
    when: (ctx) => {
      if (ctx.target.kind !== "outline-rows" || ctx.target.isTrashRoot || ctx.target.onIndentRows === undefined) {
        return false;
      }
      const rows = targetTopLevelOutlineRows(ctx);
      return rows.length > 0 && rows.some((row) => row.previousSibling !== undefined);
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        ctx.target.onIndentRows?.(targetTopLevelOutlineRows(ctx), ctx.target.caretRange);
      }
    },
  },
  {
    id: "outline.outdent",
    group: "outline",
    placements: ["command-line", "row-menu"],
    shortcutId: "outline.outdent",
    icon: IndentDecrease,
    label: (ctx) => ctx.t("outline.outdent"),
    keywords: () => ["outdent", "unnest", "shift tab", "减少缩进", "反缩进"],
    when: (ctx) => {
      if (ctx.target.kind !== "outline-rows" || ctx.target.isTrashRoot || ctx.target.onOutdentRows === undefined) {
        return false;
      }
      const rows = targetTopLevelOutlineRows(ctx);
      return rows.length > 0 && rows.some((row) => row.grandparent !== undefined);
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        ctx.target.onOutdentRows?.(targetTopLevelOutlineRows(ctx), ctx.target.caretRange);
      }
    },
  },
  {
    id: "outline.moveRowUp",
    group: "outline",
    placements: ["command-line"],
    shortcutId: "outline.moveRowUp",
    icon: ArrowUp,
    label: (ctx) => ctx.t("outline.moveUp"),
    keywords: () => ["move up", "reorder up", "上移"],
    when: (ctx) => {
      if (ctx.target.kind !== "outline-rows" || ctx.target.isTrashRoot || ctx.target.onMoveRows === undefined) {
        return false;
      }
      const rows = targetTopLevelOutlineRows(ctx);
      return rows.length > 0 && rows.some((row) => row.siblingIndex > 0);
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        ctx.target.onMoveRows?.(targetTopLevelOutlineRows(ctx), "up", ctx.target.caretRange);
      }
    },
  },
  {
    id: "outline.moveRowDown",
    group: "outline",
    placements: ["command-line"],
    shortcutId: "outline.moveRowDown",
    icon: ArrowDown,
    label: (ctx) => ctx.t("outline.moveDown"),
    keywords: () => ["move down", "reorder down", "下移"],
    when: (ctx) => {
      if (ctx.target.kind !== "outline-rows" || ctx.target.isTrashRoot || ctx.target.onMoveRows === undefined) {
        return false;
      }
      const rows = targetTopLevelOutlineRows(ctx);
      return rows.length > 0 && rows.some((row) => row.siblingIndex < row.siblingCount - 1);
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        ctx.target.onMoveRows?.(targetTopLevelOutlineRows(ctx), "down", ctx.target.caretRange);
      }
    },
  },
  {
    id: "outline.undo",
    group: "outline",
    placements: ["header-menu", "command-line"],
    shortcutId: "outline.undo",
    icon: Undo2,
    label: (ctx) => ctx.t("outline.undo"),
    keywords: () => ["undo", "撤销"],
    when: () => true,
    disabled: (ctx) => ctx.closing || !ctx.replica.canUndo(),
    run: (ctx) => ctx.ui.history("undo"),
  },
  {
    id: "outline.redo",
    group: "outline",
    placements: ["header-menu", "command-line"],
    shortcutId: "outline.redo",
    icon: Redo2,
    label: (ctx) => ctx.t("outline.redo"),
    keywords: () => ["redo", "重做"],
    when: () => true,
    disabled: (ctx) => ctx.closing || !ctx.replica.canRedo(),
    run: (ctx) => ctx.ui.history("redo"),
  },
  {
    id: "outline.restoreFromTrash",
    group: "danger",
    placements: ["row-menu", "command-line"],
    icon: RotateCcw,
    label: (ctx) => ctx.t("trash.restoreToHome"),
    keywords: () => ["restore", "trash", "undelete", "恢复", "还原"],
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return ctx.target.kind === "outline-rows" && ctx.target.isTrashRoot && row !== undefined && row.depth === 0;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row === undefined) {
        return;
      }
      if (ctx.target.kind === "outline-rows" && ctx.target.onRestoreFromTrash !== undefined) {
        ctx.target.onRestoreFromTrash(row.line.node);
        return;
      }
      ctx.replica.execute(move, { parent: ctx.replica.system.trash, node: row.line.node }, ctx.replica.system.home);
    },
  },
  {
    id: "outline.deleteNode",
    group: "danger",
    placements: ["row-menu", "sidebar-menu", "table-row-menu", "command-line"],
    shortcutId: "outline.deleteNode",
    iconFor: (ctx) => {
      if (ctx.target.kind === "sidebar-node") {
        return ctx.target.row?.link === "reference" ? Unlink : Trash2;
      }
      const row = singleOutlineRow(ctx);
      return row?.line.link === "reference" ? Unlink : Trash2;
    },
    label: (ctx) => {
      if (ctx.target.kind === "sidebar-node") {
        return ctx.target.row?.link === "reference" ? ctx.t("outline.removeReference") : ctx.t("outline.deleteNode");
      }
      const rows = targetTopLevelOutlineRows(ctx);
      if (rows.length > 1) {
        return ctx.t("outline.deleteSelected", rows.length);
      }
      const row = rows[0];
      return row?.line.link === "reference" ? ctx.t("outline.removeReference") : ctx.t("outline.deleteNode");
    },
    keywords: () => ["delete", "remove", "trash", "unlink", "删除", "移除"],
    destructive: true,
    when: (ctx) => {
      if (ctx.target.kind === "sidebar-node") {
        return ctx.target.row?.canDelete === true;
      }
      if (ctx.target.kind === "table-row") {
        return ctx.target.canDelete === true && ctx.target.onDelete !== undefined;
      }
      if (ctx.target.kind !== "outline-rows") {
        return false;
      }
      const rows = targetTopLevelOutlineRows(ctx);
      return rows.length > 0 && rows.some((row) => row.line.canDelete);
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.kind === "sidebar-node" && ctx.target.row !== undefined) {
        ctx.replica.execute(deleteOccurrence, ctx.target.row);
        return;
      }
      if (ctx.target.kind === "table-row") {
        ctx.target.onDelete?.();
        return;
      }
      if (ctx.target.kind === "outline-rows") {
        const deletable = targetTopLevelOutlineRows(ctx).filter((row) => row.line.canDelete);
        ctx.target.onDeleteRows?.(deletable);
      }
    },
  },
];
