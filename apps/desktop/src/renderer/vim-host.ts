// Purpose: Coordinates @cairn/input/vim VimController across Lode TextEditable, Pane (Outline/Table), Sidebar, and region focus with Insert-text capture for `.` repeat.

import type { KeyEventLike } from "@cairn/input";
import {
  VimController,
  type VimAction,
  type VimExecutionOutcome,
  type VimInputContext,
  type VimMode,
  type VimRegionDirection,
  type VimState,
} from "@cairn/input/vim";
import type { VimCharVisualRange, VimItemRegisterPayload, VimOuterSurface, VimTextSurface } from "./vim-surface.ts";
import { executeVimTextAction } from "./vim-text-ops.ts";

export type DesktopVimHostOptions = Readonly<{
  enabled?: boolean;
  onFocusRegion: (direction: VimRegionDirection) => boolean;
}>;

export type VimDispatchTarget = Readonly<{
  text?: VimTextSurface;
  outer?: VimOuterSurface;
}>;

type InsertSessionBaseline = Readonly<{
  text: string;
  caretStart: number;
}>;

/** Computes the net text inserted between entering Insert mode and exiting Insert mode (for `.` replay). */
function computeInsertedText(baseline: InsertSessionBaseline, currentText: string, currentHead: number): string {
  const prefix = baseline.text.slice(0, baseline.caretStart);
  const suffix = baseline.text.slice(baseline.caretStart);
  if (currentText.startsWith(prefix) && currentText.endsWith(suffix)) {
    const end = currentText.length - suffix.length;
    if (end >= prefix.length) {
      return currentText.slice(prefix.length, end);
    }
  }
  return currentHead > baseline.caretStart && currentHead <= currentText.length
    ? currentText.slice(baseline.caretStart, currentHead)
    : "";
}

/**
 * Single desktop coordinator bridging `@cairn/input/vim` to any active TextEditable + Outer surface.
 * Zero DOM dependencies — runs identically in browser and cross-view Node contract tests.
 */
export class DesktopVimHost {
  readonly controller: VimController<VimItemRegisterPayload>;
  readonly #onFocusRegion: (direction: VimRegionDirection) => boolean;
  #charVisual: VimCharVisualRange | undefined;
  #insertBaseline: InsertSessionBaseline | undefined;

  constructor(options: DesktopVimHostOptions) {
    this.controller = new VimController<VimItemRegisterPayload>({
      enabled: options.enabled ?? false,
      mergeItemPayloads: (existing, incoming) => [...existing, ...incoming],
    });
    this.#onFocusRegion = options.onFocusRegion;
  }

  get enabled(): boolean {
    return this.controller.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.#charVisual = undefined;
    this.#insertBaseline = undefined;
    this.controller.setEnabled(enabled);
  }

  getState(): VimState {
    return this.controller.getState();
  }

  getMode(): VimMode {
    return this.controller.getMode();
  }

  subscribe(listener: () => void): () => void {
    return this.controller.subscribe(listener);
  }

  onRegionChange(): void {
    this.#charVisual = undefined;
    this.#insertBaseline = undefined;
    this.controller.onRegionChange();
  }

  onOverlayOpen(): void {
    this.controller.onOverlayOpen();
  }

  onBlur(): void {
    this.controller.onBlur();
  }

  /** Resets Visual / Operator-Pending state when a plain pointer click clears selection without exiting Insert mode. */
  onPointerFocus(): void {
    if (!this.enabled) {
      return;
    }
    const mode = this.getMode();
    if (mode === "visual" || mode === "visual-line" || mode === "operator-pending") {
      this.#charVisual = undefined;
      this.controller.resetPending({ exitToNormal: true });
    }
  }

  /** True while Vim is active and in a non-Insert modal state that must block raw text insertion into ProseMirror. */
  blocksTextInput(): boolean {
    return this.enabled && this.getMode() !== "insert";
  }

  /** Dispatches a raw keydown event through `@cairn/input/vim` and executes emitted actions atomically on the active surface. */
  handleKeyDown(event: KeyEventLike, target: VimDispatchTarget): boolean {
    if (!this.enabled) {
      return false;
    }
    const { text, outer } = target;
    const textRead = text?.read();
    const context: VimInputContext = {
      hasTextEditable: text !== undefined,
      readOnly: text !== undefined ? !text.writable && (outer?.readOnly ?? true) : (outer?.readOnly ?? false),
      hasActivePopup: text?.hasActivePopup?.() ?? false,
      hasSelection: this.#charVisual !== undefined || (outer?.hasSelection() ?? false),
      textBoundary:
        textRead === undefined
          ? undefined
          : {
              up: textRead.atTopWrap,
              down: textRead.atBottomWrap,
              start: textRead.head === 0,
              end: textRead.head >= textRead.text.length,
            },
    };

    let freshLineInsert = false;
    const wasInsert = this.getMode() === "insert";
    const result = this.controller.handleKeyDown(event, context, (action) => {
      if (
        (action.type === "enter-insert" && (action.placement === "open-below" || action.placement === "open-above")) ||
        ((action.type === "item-operator" || (action.type === "visual-operator" && action.linewise)) &&
          action.operator === "change")
      ) {
        freshLineInsert = true;
      }
      return this.#executeAction(action, target);
    });
    const isInsert = this.getMode() === "insert";

    if (!wasInsert && isInsert) {
      if (freshLineInsert) {
        this.#insertBaseline = { text: "", caretStart: 0 };
      } else if (text !== undefined) {
        const after = text.read();
        this.#insertBaseline = { text: after.text, caretStart: after.head };
      }
    } else if (wasInsert && !isInsert) {
      if (this.#insertBaseline !== undefined && text !== undefined) {
        const current = text.read();
        this.controller.commitInsertText(computeInsertedText(this.#insertBaseline, current.text, current.head));
      }
      this.#insertBaseline = undefined;
    }

    if (this.getMode() !== "visual") {
      this.#charVisual = undefined;
    }
    return result.handled;
  }

  #executeAction(action: VimAction, target: VimDispatchTarget): VimExecutionOutcome {
    const { text, outer } = target;

    if (action.type === "region-focus") {
      const focused = this.#onFocusRegion(action.direction);
      if (focused) {
        this.onRegionChange();
      }
      return { applied: focused };
    }

    if (action.type === "exit-insert" && this.#insertBaseline !== undefined && text !== undefined) {
      const current = text.read();
      this.controller.commitInsertText(computeInsertedText(this.#insertBaseline, current.text, current.head));
      this.#insertBaseline = undefined;
    }

    if (action.type === "hybrid-vertical-move") {
      if (text !== undefined && !action.extend && action.count === 1 && text.moveWrappedVertical !== undefined) {
        if (text.moveWrappedVertical(action.direction, false)) {
          return { applied: true };
        }
      }
      if (outer !== undefined) {
        this.#charVisual = undefined;
        return { applied: outer.moveSpatial(action.direction, action.count, action.extend) };
      }
      return { applied: false };
    }

    if (action.type === "spatial-move") {
      this.#charVisual = undefined;
      return { applied: outer?.moveSpatial(action.direction, action.count, action.extend) ?? false };
    }

    if (action.type === "goto-line") {
      this.#charVisual = undefined;
      return { applied: outer?.gotoLine(action.line, action.extend) ?? false };
    }

    if (action.type === "enter-visual" && action.linewise) {
      this.#charVisual = undefined;
      return { applied: outer?.enterVisualLine() ?? false };
    }

    if (action.type === "visual-swap-anchor" && this.#charVisual === undefined) {
      return { applied: outer?.swapVisualAnchor() ?? false };
    }

    if (action.type === "enter-insert" && (action.placement === "open-below" || action.placement === "open-above")) {
      this.#charVisual = undefined;
      return outer?.openRow?.(action.placement, action.count, action.replayText) ?? { applied: false };
    }

    if (action.type === "join-lines") {
      this.#charVisual = undefined;
      return outer?.joinRows?.(action.count) ?? { applied: false };
    }

    if (action.type === "fold") {
      return { applied: outer?.fold?.(action.action) ?? false };
    }

    if (action.type === "undo" || action.type === "redo") {
      return { applied: outer?.history?.(action.type, action.count) ?? false };
    }

    if (action.type === "item-operator") {
      this.#charVisual = undefined;
      return outer?.runItemOperator(action, this.controller) ?? { applied: false };
    }

    if (text !== undefined) {
      const textOutcome = executeVimTextAction(action, {
        surface: text,
        controller: this.controller,
        getCharVisual: () => this.#charVisual,
        setCharVisual: (next) => {
          this.#charVisual = next;
        },
      });
      if (textOutcome !== undefined) {
        return textOutcome;
      }
    }

    if (action.type === "visual-operator") {
      return outer?.runItemOperator(action, this.controller) ?? { applied: false };
    }

    if (action.type === "paste" || action.type === "visual-paste") {
      return outer?.pasteItems?.(action, this.controller) ?? { applied: false };
    }

    if (action.type === "clear-selection") {
      this.#charVisual = undefined;
      outer?.clearSelection();
      return { applied: true };
    }

    return { applied: false };
  }
}
