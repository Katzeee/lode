// Purpose: Declares structural outline, multi-selection, Escape, Trash restoration, and Undo/Redo commands using capability bundles.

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
import type { CommandDefinition } from "./types.ts";

export const OUTLINE_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "outline.selectAll",
    group: "selection",
    placements: ["command-line"],
    shortcutId: "outline.selectAll",
    icon: CheckCheck,
    label: (ctx) => ctx.t("outline.selectAll"),
    keywords: () => ["select all", "全选"],
    when: (ctx) => ctx.target.selection !== undefined,
    run: (ctx) => ctx.target.selection?.selectAll(),
  },
  {
    id: "outline.clearSelection",
    group: "selection",
    placements: ["command-line"],
    shortcutId: "outline.escape",
    icon: X,
    label: (ctx) => ctx.t("outline.clearSelection"),
    keywords: () => ["unselect", "clear selection", "deselect", "取消选择", "清除选区"],
    when: (ctx) => (ctx.target.selection?.selectedCount ?? 0) > 0,
    run: (ctx) => ctx.target.selection?.clearSelection(),
  },
  {
    id: "outline.escape",
    group: "selection",
    placements: [],
    shortcutId: "outline.escape",
    label: (ctx) => ctx.t("outline.clearSelection"),
    when: (ctx) => {
      const sel = ctx.target.selection;
      return sel !== undefined && (sel.selectedCount > 0 || sel.selectFocused !== undefined);
    },
    run: (ctx) => {
      const sel = ctx.target.selection;
      if (sel === undefined) {
        return;
      }
      if (sel.selectedCount > 0) {
        sel.clearSelection();
      } else {
        sel.selectFocused?.();
      }
    },
  },
  {
    id: "outline.indent",
    group: "outline",
    placements: ["command-line"],
    shortcutId: "outline.indent",
    icon: IndentIncrease,
    label: (ctx) => ctx.t("outline.indent"),
    keywords: () => ["indent", "nest", "tab", "缩进"],
    when: (ctx) => ctx.target.treeEdit?.canIndent === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.treeEdit?.indent(),
  },
  {
    id: "outline.outdent",
    group: "outline",
    placements: ["command-line"],
    shortcutId: "outline.outdent",
    icon: IndentDecrease,
    label: (ctx) => ctx.t("outline.outdent"),
    keywords: () => ["outdent", "unnest", "shift tab", "减少缩进", "反缩进"],
    when: (ctx) => ctx.target.treeEdit?.canOutdent === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.treeEdit?.outdent(),
  },
  {
    id: "outline.moveRowUp",
    group: "outline",
    placements: ["command-line"],
    shortcutId: "outline.moveRowUp",
    icon: ArrowUp,
    label: (ctx) => ctx.t("outline.moveUp"),
    keywords: () => ["move up", "reorder up", "上移"],
    when: (ctx) => ctx.target.treeEdit?.canMoveUp === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.treeEdit?.moveUp(),
  },
  {
    id: "outline.moveRowDown",
    group: "outline",
    placements: ["command-line"],
    shortcutId: "outline.moveRowDown",
    icon: ArrowDown,
    label: (ctx) => ctx.t("outline.moveDown"),
    keywords: () => ["move down", "reorder down", "下移"],
    when: (ctx) => ctx.target.treeEdit?.canMoveDown === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.treeEdit?.moveDown(),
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
    when: (ctx) => ctx.target.trashRestorable !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.trashRestorable?.restore(),
  },
  {
    id: "outline.deleteNode",
    group: "danger",
    placements: ["row-menu", "sidebar-menu", "command-line"],
    shortcutId: "outline.deleteNode",
    iconFor: (ctx) => (ctx.target.deletable?.isReference ? Unlink : Trash2),
    label: (ctx) => {
      const deletable = ctx.target.deletable;
      if (deletable !== undefined && deletable.count > 1) {
        return ctx.t("outline.deleteSelected", deletable.count);
      }
      return deletable?.isReference ? ctx.t("outline.removeReference") : ctx.t("outline.deleteNode");
    },
    keywords: () => ["delete", "remove", "trash", "unlink", "删除", "移除"],
    destructive: true,
    when: (ctx) => ctx.target.deletable !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.deletable?.delete(),
  },
];
