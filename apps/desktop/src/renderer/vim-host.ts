// Purpose: Coordinates @cairn/input/vim VimController across Lode TextEditable, Pane (Outline/Table), Sidebar, and region focus with Insert-session undo grouping and `.` repeat capture.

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

function isInsertEnteringAction(action: VimAction): boolean {
  if (action.type === "enter-insert") {
    return action.replayText === undefined;
  }
  return action.type === "text-operator" || action.type === "item-operator" || action.type === "visual-operator"
    ? action.operator === "change" && action.replayText === undefined
    : false;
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
  #closeUndoGroup: (() => void) | undefined;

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
    this.#endUndoGroup();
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
    this.#endUndoGroup();
    this.controller.onRegionChange();
  }

  onOverlayOpen(): void {
    this.#endUndoGroup();
    this.controller.onOverlayOpen();
  }

  onBlur(): void {
    this.#endUndoGroup();
    this.controller.onBlur();
  }

  /** Resets Visual / Operator-Pending state and ends any open Insert undo group on plain pointer focus. */
  onPointerFocus(): void {
    if (!this.enabled) {
      return;
    }
    this.#endUndoGroup();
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
    const { outer } = target;
    // A read-only container (e.g. Trash or closing workspace) dominates both structural and text writes.
    const outerReadOnly = outer?.readOnly === true;
    const text =
      target.text === undefined ? undefined : outerReadOnly ? { ...target.text, writable: false } : target.text;
    const textRead = text?.read();
    const context: VimInputContext = {
      hasTextEditable: text !== undefined,
      readOnly: outerReadOnly || (text !== undefined && !text.writable && outer === undefined),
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
      if (!wasInsert && isInsertEnteringAction(action) && !outerReadOnly && outer?.beginUndoGroup !== undefined) {
        this.#endUndoGroup();
        this.#closeUndoGroup = outer.beginUndoGroup();
      }
      if (
        (action.type === "enter-insert" && (action.placement === "open-below" || action.placement === "open-above")) ||
        ((action.type === "item-operator" || (action.type === "visual-operator" && action.linewise)) &&
          action.operator === "change")
      ) {
        freshLineInsert = true;
      }
      return this.#executeAction(action, text, outer);
    });
    const isInsert = this.getMode() === "insert";

    if (!wasInsert && isInsert) {
      if (freshLineInsert) {
        this.#insertBaseline = { text: "", caretStart: 0 };
      } else if (text !== undefined) {
        const after = text.read();
        this.#insertBaseline = { text: after.text, caretStart: after.head };
      }
    } else if (!isInsert) {
      if (wasInsert && this.#insertBaseline !== undefined && text !== undefined) {
        const current = text.read();
        this.controller.commitInsertText(computeInsertedText(this.#insertBaseline, current.text, current.head));
      }
      this.#insertBaseline = undefined;
      this.#endUndoGroup();
    }

    if (this.getMode() !== "visual") {
      this.#charVisual = undefined;
    }
    return result.handled;
  }

  #endUndoGroup(): void {
    const close = this.#closeUndoGroup;
    this.#closeUndoGroup = undefined;
    close?.();
  }

  #runText(action: VimAction, text: VimTextSurface | undefined): VimExecutionOutcome {
    if (text === undefined) {
      return { applied: false };
    }
    return (
      executeVimTextAction(action, {
        surface: text,
        controller: this.controller,
        getCharVisual: () => this.#charVisual,
        setCharVisual: (next) => {
          this.#charVisual = next;
        },
      }) ?? { applied: false }
    );
  }

  #executeAction(
    action: VimAction,
    text: VimTextSurface | undefined,
    outer: VimOuterSurface | undefined,
  ): VimExecutionOutcome {
    switch (action.type) {
      case "region-focus": {
        const focused = this.#onFocusRegion(action.direction);
        if (focused) {
          this.onRegionChange();
        }
        return { applied: focused };
      }
      case "exit-insert": {
        if (this.#insertBaseline !== undefined && text !== undefined) {
          const current = text.read();
          this.controller.commitInsertText(computeInsertedText(this.#insertBaseline, current.text, current.head));
          this.#insertBaseline = undefined;
        }
        this.#endUndoGroup();
        return this.#runText(action, text);
      }
      case "hybrid-vertical-move": {
        if (action.extend) {
          // Single-selection invariant: characterwise Visual never activates outer row selection.
          return this.getMode() === "visual" || this.#charVisual !== undefined
            ? { applied: false }
            : { applied: outer?.moveSpatial(action.direction, action.count, true) ?? false };
        }
        if (action.count === 1 && (text?.moveWrappedVertical?.(action.direction, false) ?? false)) {
          return { applied: true };
        }
        this.#charVisual = undefined;
        return { applied: outer?.moveSpatial(action.direction, action.count, false) ?? false };
      }
      case "spatial-move":
        this.#charVisual = undefined;
        return { applied: outer?.moveSpatial(action.direction, action.count, action.extend) ?? false };
      case "goto-line":
        this.#charVisual = undefined;
        return { applied: outer?.gotoLine(action.line, action.extend) ?? false };
      case "enter-visual":
        if (action.linewise) {
          this.#charVisual = undefined;
          return { applied: outer?.enterVisualLine() ?? false };
        }
        return this.#runText(action, text);
      case "visual-swap-anchor":
        return this.#charVisual !== undefined
          ? this.#runText(action, text)
          : { applied: outer?.swapVisualAnchor() ?? false };
      case "enter-insert":
        if (action.placement === "open-below" || action.placement === "open-above") {
          this.#charVisual = undefined;
          return outer?.openRow?.(action.placement, action.count, action.replayText) ?? { applied: false };
        }
        return this.#runText(action, text);
      case "join-lines":
        this.#charVisual = undefined;
        return outer?.joinRows?.(action.count) ?? { applied: false };
      case "fold":
        return { applied: outer?.fold?.(action.action) ?? false };
      case "undo":
      case "redo":
        return { applied: outer?.history?.(action.type, action.count) ?? false };
      case "item-operator":
        this.#charVisual = undefined;
        return outer?.runItemOperator(action, this.controller) ?? { applied: false };
      case "visual-operator":
        if (action.linewise) {
          this.#charVisual = undefined;
          return outer?.runItemOperator({ ...action, linewise: true }, this.controller) ?? { applied: false };
        }
        // Strictly text-layer: characterwise visual edits never fall through to outer node deletion.
        return this.#runText(action, text);
      case "visual-paste":
        if (action.linewise) {
          this.#charVisual = undefined;
          return outer?.pasteItems?.({ ...action, linewise: true }, this.controller) ?? { applied: false };
        }
        return this.#runText(action, text);
      case "paste": {
        const entry = this.controller.readRegister(action.register);
        if (entry === undefined) {
          return { applied: false };
        }
        return entry.kind === "items"
          ? (outer?.pasteItems?.(action, this.controller) ?? { applied: false })
          : this.#runText(action, text);
      }
      case "text-motion":
      case "select-text-object":
      case "text-operator":
      case "replace-char":
      case "toggle-case":
      case "dismiss-popup":
        return this.#runText(action, text);
      case "clear-selection":
        if (this.#charVisual !== undefined) {
          return this.#runText(action, text);
        }
        outer?.clearSelection();
        return { applied: true };
    }
  }
}
