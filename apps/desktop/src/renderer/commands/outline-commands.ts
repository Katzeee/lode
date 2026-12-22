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
    label: () => "outline.selectAll",
    when: (ctx) => ctx.target.selection !== undefined,
    run: (ctx) => ctx.target.selection?.selectAll(),
  },
  {
    id: "outline.clearSelection",
    group: "selection",
    placements: ["command-line"],
    shortcutId: "outline.escape",
    icon: X,
    label: () => "outline.clearSelection",
    when: (ctx) => (ctx.target.selection?.selectedCount ?? 0) > 0,
    run: (ctx) => ctx.target.selection?.clearSelection(),
  },
  {
    id: "outline.escape",
    group: "selection",
    placements: [],
    shortcutId: "outline.escape",
    label: () => "outline.clearSelection",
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
    label: () => "outline.indent",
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
    label: () => "outline.outdent",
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
    label: () => "outline.moveUp",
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
    label: () => "outline.moveDown",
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
    label: () => "outline.undo",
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
    label: () => "outline.redo",
    when: () => true,
    disabled: (ctx) => ctx.closing || !ctx.replica.canRedo(),
    run: (ctx) => ctx.ui.history("redo"),
  },
  {
    id: "outline.restoreFromTrash",
    group: "danger",
    placements: ["row-menu", "command-line"],
    icon: RotateCcw,
    label: () => "trash.restoreToHome",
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
        const count = deletable.count;
        return { key: "outline.deleteSelected", render: (t) => t("outline.deleteSelected", count) };
      }
      return deletable?.isReference ? "outline.removeReference" : "outline.deleteNode";
    },
    destructive: true,
    when: (ctx) => ctx.target.deletable !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.deletable?.delete(),
  },
];
