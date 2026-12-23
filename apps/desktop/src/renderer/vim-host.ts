// Purpose: Coordinates @cairn/input/vim VimController with a single mode-transition gate, editor-bound InsertSession, and strict action-domain routing.

import type { KeyEventLike } from "@cairn/input";
import {
  VimController,
  type VimAction,
  type VimExecutionOutcome,
  type VimMode,
  type VimRegionDirection,
  type VimState,
} from "@cairn/input/vim";
import {
  buildVimInputContext,
  createCommandInsertSession,
  createContinuationInsertSession,
  createMaterializedInsertSession,
  isBlockedCrossNodeVisualMove,
  isFreshLineInsertAction,
  isInsertEnteringAction,
  reconcileVimModeTransition,
  settleVimInsertSession,
  type InsertSession,
  type MaterializedInsertArgs,
} from "./vim-insert-session.ts";
import type {
  VimCharVisualRange,
  VimItemRegisterPayload,
  VimOuterExecutionOutcome,
  VimOuterSurface,
  VimTextSurface,
} from "./vim-surface.ts";
import {
  dispatchVimDisplayVerticalMove,
  dispatchVimTextMotion,
  executeVimTextAction,
  readVimCaretOffset,
} from "./vim-text-ops.ts";

export type DesktopVimHostOptions = Readonly<{
  enabled?: boolean;
  onFocusRegion: (direction: VimRegionDirection) => boolean;
}>;

export type VimDispatchTarget = Readonly<{
  text?: VimTextSurface;
  outer?: VimOuterSurface;
}>;

/**
 * Single desktop coordinator bridging `@cairn/input/vim` to any active TextEditable + Outer surface.
 * Enforces three invariants: single mode-transition gate, single active selection, and editor-bound InsertSession.
 */
export class DesktopVimHost {
  readonly controller: VimController<VimItemRegisterPayload>;
  readonly #onFocusRegion: (direction: VimRegionDirection) => boolean;
  #charVisual: VimCharVisualRange | undefined;
  #insertSession: InsertSession | undefined;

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
    this.#settleInsertSession();
    this.#charVisual = undefined;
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

  onRegionChange(outer?: VimOuterSurface): void {
    const prevMode = this.getMode();
    this.#settleInsertSession();
    this.controller.onRegionChange();
    this.#reconcileModeTransition(prevMode, this.getMode(), undefined, outer);
  }

  onOverlayOpen(): void {
    this.#settleInsertSession();
    this.controller.onOverlayOpen();
  }

  onBlur(): void {
    this.#settleInsertSession();
    this.controller.onBlur();
  }

  /** Settles an editor-bound InsertSession when focus leaves that specific editor. */
  onEditorBlur(editorId: string | symbol): void {
    if (this.enabled && this.#insertSession?.editorId === editorId) {
      this.#settleInsertSession();
    }
  }

  /** Binds a freshly mounted Insert target (`o`/`O`) or starts a fresh undo-grouped InsertSession on pointer focus. */
  onEditorFocus(text: VimTextSurface, outer?: VimOuterSurface): void {
    if (!this.enabled || this.getMode() !== "insert") {
      return;
    }
    if (this.#insertSession !== undefined) {
      if (this.#insertSession.editorId === text.id) {
        this.#insertSession.readSnapshot = text.read;
        return;
      }
      this.#settleInsertSession();
    }
    this.#insertSession = createContinuationInsertSession(text, outer);
  }

  /** Hands an in-flight virtual-draft Insert session over to the newly materialized real editor in one Undo/repeat unit. */
  adoptMaterializedInsert(args: MaterializedInsertArgs): void {
    if (!this.enabled || this.getMode() !== "insert") {
      args.closeUndoGroup?.();
      return;
    }
    this.#settleInsertSession();
    this.#insertSession = createMaterializedInsertSession(args);
  }

  /** Resets Visual / Operator-Pending through the mode gate and settles any foreign editor's InsertSession. */
  onPointerFocus(editorId: string | symbol, outer?: VimOuterSurface): void {
    if (!this.enabled) {
      return;
    }
    if (this.#insertSession !== undefined && this.#insertSession.editorId !== editorId) {
      this.#settleInsertSession();
    }
    const prevMode = this.getMode();
    if (prevMode === "visual" || prevMode === "visual-line" || prevMode === "operator-pending") {
      this.controller.resetPending({ exitToNormal: true });
      this.#reconcileModeTransition(prevMode, this.getMode(), undefined, outer);
    }
  }

  /** True while Vim is active and in a non-Insert modal state that must block raw text insertion into ProseMirror. */
  blocksTextInput(): boolean {
    return this.enabled && this.getMode() !== "insert";
  }

  /** Dispatches a raw keydown event through `@cairn/input/vim` and reconciles mode, selection, and InsertSession atomically. */
  handleKeyDown(event: KeyEventLike, target: VimDispatchTarget): boolean {
    if (!this.enabled) {
      return false;
    }
    const { outer } = target;
    const outerReadOnly = outer?.readOnly === true;
    const text =
      target.text === undefined ? undefined : outerReadOnly ? { ...target.text, writable: false } : target.text;

    if (this.#insertSession !== undefined && text !== undefined) {
      if (this.#insertSession.editorId === text.id) {
        this.#insertSession.readSnapshot = text.read;
      } else {
        this.#settleInsertSession();
      }
    }

    const context = buildVimInputContext(text, outer, this.#charVisual, outerReadOnly);
    const prevMode = this.getMode();
    let freshLineInsert = false;
    let pendingTargetId: string | symbol | undefined;
    let pendingUndoClose: (() => void) | undefined;

    const result = this.controller.handleKeyDown(event, context, (action) => {
      if (
        prevMode !== "insert" &&
        isInsertEnteringAction(action) &&
        !outerReadOnly &&
        outer?.beginUndoGroup !== undefined
      ) {
        this.#settleInsertSession();
        pendingUndoClose = outer.beginUndoGroup();
      }
      if (isFreshLineInsertAction(action)) {
        freshLineInsert = true;
      }
      const outcome = this.#executeAction(action, prevMode, text, outer);
      if (outcome.targetEditorId !== undefined) {
        pendingTargetId = outcome.targetEditorId;
      }
      return outcome;
    });

    const nextMode = this.getMode();
    this.#reconcileModeTransition(prevMode, nextMode, text, outer);

    if (prevMode !== "insert" && nextMode === "insert") {
      const targetId = pendingTargetId ?? text?.id;
      if (targetId !== undefined) {
        this.#insertSession = createCommandInsertSession({
          targetId,
          text,
          freshLineInsert,
          closeUndoGroup: pendingUndoClose,
        });
        pendingUndoClose = undefined;
      }
    }
    pendingUndoClose?.();
    return result.handled;
  }

  #reconcileModeTransition(
    prevMode: VimMode,
    nextMode: VimMode,
    text: VimTextSurface | undefined,
    outer: VimOuterSurface | undefined,
  ): void {
    reconcileVimModeTransition(prevMode, nextMode, {
      text,
      outer,
      clearCharVisual: () => void (this.#charVisual = undefined),
      settleInsertSession: () => this.#settleInsertSession(),
    });
  }

  #settleInsertSession(): void {
    const session = this.#insertSession;
    this.#insertSession = undefined;
    settleVimInsertSession(session, this.controller);
  }

  #runText(action: VimAction, text: VimTextSurface | undefined): VimExecutionOutcome {
    return text === undefined
      ? { applied: false }
      : (executeVimTextAction(action, {
          surface: text,
          controller: this.controller,
          getCharVisual: () => this.#charVisual,
          setCharVisual: (next) => void (this.#charVisual = next),
        }) ?? { applied: false });
  }

  #executeAction(
    action: VimAction,
    prevMode: VimMode,
    text: VimTextSurface | undefined,
    outer: VimOuterSurface | undefined,
  ): VimOuterExecutionOutcome {
    if (isBlockedCrossNodeVisualMove(action, prevMode, this.#charVisual)) {
      return { applied: false };
    }

    const visualOpts = { fromVisualLine: prevMode === "visual-line" };
    switch (action.type) {
      case "region-focus": {
        const focused = this.#onFocusRegion(action.direction);
        if (focused) {
          this.onRegionChange(outer);
        }
        return { applied: focused };
      }
      case "exit-insert":
        this.#settleInsertSession();
        return this.#runText(action, text);
      case "display-vertical-move":
        return dispatchVimDisplayVerticalMove(action, text, outer);
      case "spatial-move":
        return {
          applied: outer?.moveSpatial(action.direction, action.count, action.extend, readVimCaretOffset(text)) ?? false,
        };
      case "tree-move":
        return {
          applied: outer?.moveTree?.(action.motion, action.count, action.extend, readVimCaretOffset(text)) ?? false,
        };
      case "goto-line":
        return { applied: outer?.gotoLine(action.line, action.extend) ?? false };
      case "enter-visual":
        return action.linewise ? { applied: outer?.enterVisualLine() ?? false } : this.#runText(action, text);
      case "visual-swap-anchor":
        return this.#charVisual !== undefined
          ? this.#runText(action, text)
          : { applied: outer?.swapVisualAnchor() ?? false };
      case "enter-insert":
        return action.placement === "open-below" || action.placement === "open-above"
          ? (outer?.openRow?.(action.placement, action.count, action.replayText) ?? { applied: false })
          : this.#runText(action, text);
      case "join-lines":
        return outer?.joinRows?.(action.count) ?? { applied: false };
      case "fold":
        return { applied: outer?.fold?.(action.action) ?? false };
      case "activate":
        return { applied: outer?.activate?.() ?? false };
      case "undo":
      case "redo":
        return { applied: outer?.history?.(action.type, action.count) ?? false };
      case "item-operator":
        return outer?.runItemOperator(action, this.controller, { fromVisualLine: false }) ?? { applied: false };
      case "visual-operator":
        return action.linewise
          ? (outer?.runItemOperator({ ...action, linewise: true }, this.controller, visualOpts) ?? { applied: false })
          : this.#runText(action, text);
      case "visual-paste":
        return action.linewise
          ? (outer?.pasteItems?.({ ...action, linewise: true }, this.controller, visualOpts) ?? { applied: false })
          : this.#runText(action, text);
      case "paste": {
        const entry = this.controller.readRegister(action.register);
        if (entry === undefined) {
          return { applied: false };
        }
        return entry.kind === "items"
          ? (outer?.pasteItems?.(action, this.controller, { fromVisualLine: false }) ?? { applied: false })
          : this.#runText(action, text);
      }
      case "text-motion":
        return dispatchVimTextMotion(action, text, outer, () => this.#runText(action, text));
      case "select-text-object":
      case "text-operator":
      case "replace-char":
      case "toggle-case":
      case "dismiss-popup":
        return this.#runText(action, text);
      case "clear-selection":
        return this.#charVisual !== undefined
          ? this.#runText(action, text)
          : (outer?.clearSelection(), { applied: true });
    }
  }
}
