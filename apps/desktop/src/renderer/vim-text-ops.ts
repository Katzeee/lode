// Purpose: Executes text-level Vim motions, text objects, operators, characterwise Visual edits, and text paste against any VimTextSurface.

import {
  clampNormalOffset,
  isVimWordMotion,
  resolveTextMotion,
  resolveTextObject,
  type VimAction,
  type VimController,
  type VimExecutionOutcome,
} from "@cairn/input/vim";
import {
  countGraphemes,
  graphemeEndAt,
  lastGraphemeStartBefore,
  type VimCharVisualRange,
  type VimItemRegisterPayload,
  type VimOuterSurface,
  type VimTextSurface,
} from "./vim-surface.ts";
import { executeTextEditOp, resolveVisualSliceRange, type VimTextExecutionEnv } from "./vim-text-edits.ts";

export type { VimTextExecutionEnv } from "./vim-text-edits.ts";

export function readVimCaretOffset(text: VimTextSurface | undefined): number | undefined {
  if (text === undefined) {
    return undefined;
  }
  const snap = text.read();
  return clampNormalOffset(snap.text, snap.head);
}

/** Executes `gj` / `gk` by sharing one display-line goal across wrapped steps and adjacent Pane site crossings. */
export function dispatchVimDisplayVerticalMove(
  action: Extract<VimAction, { type: "display-vertical-move" }>,
  text: VimTextSurface | undefined,
  outer: VimOuterSurface | undefined,
): VimExecutionOutcome {
  if (action.extend) {
    return {
      applied: outer?.moveSpatial(action.direction, action.count, true, readVimCaretOffset(text)) ?? false,
    };
  }
  const rawGoal =
    text?.readDisplayGoal?.() ?? (text === undefined ? undefined : { column: readVimCaretOffset(text) ?? 0 });
  const targetX = outer?.captureDisplayGoal?.(rawGoal);
  let remaining = Math.max(1, action.count);
  let moved = false;
  while (remaining > 0 && text?.moveWrappedVertical?.(action.direction, false, targetX) === true) {
    remaining--;
    moved = true;
  }
  if (remaining > 0) {
    const crossed =
      outer?.moveDisplayVertical !== undefined
        ? outer.moveDisplayVertical(action.direction, remaining, rawGoal)
        : (outer?.moveSpatial(action.direction, remaining, false, rawGoal?.column) ?? false);
    moved = crossed || moved;
  }
  return { applied: moved };
}

/** Routes a Normal-mode `text-motion` across outer Pane word/slot navigation when applicable, else runs single-line motion and updates horizontal goal memory. */
export function dispatchVimTextMotion(
  action: Extract<VimAction, { type: "text-motion" }>,
  text: VimTextSurface | undefined,
  outer: VimOuterSurface | undefined,
  runLocal: () => VimExecutionOutcome,
): VimExecutionOutcome {
  if (!action.extend && text !== undefined) {
    const snap = text.read();
    const normalHead = clampNormalOffset(snap.text, snap.head);
    if (isVimWordMotion(action.motion) && outer?.moveWord !== undefined) {
      return { applied: outer.moveWord(action.motion, action.count, text) };
    }
    if (action.motion === "left" || action.motion === "right") {
      const atEdge =
        action.motion === "left"
          ? normalHead === 0
          : snap.text.length === 0 || normalHead === lastGraphemeStartBefore(snap.text, snap.text.length);
      if (atEdge && outer?.moveSpatial(action.motion, 1, false) === true) {
        return { applied: true };
      }
    }
  }
  const outcome = runLocal();
  if (!action.extend && outcome.applied) {
    outer?.onHorizontalTextMove?.(action.motion === "line-end" ? "sticky-end" : "reset");
  }
  return outcome;
}

function applyInclusiveCharVisual(surface: VimTextSurface, text: string, visual: VimCharVisualRange): void {
  if (text.length === 0) {
    surface.setSelection(0, 0);
    return;
  }
  if (visual.head >= visual.anchor) {
    surface.setSelection(visual.anchor, graphemeEndAt(text, visual.head));
  } else {
    surface.setSelection(graphemeEndAt(text, visual.anchor), visual.head);
  }
}

function applyTextOperatorRange(
  surface: VimTextSurface,
  controller: VimController<VimItemRegisterPayload>,
  text: string,
  range: Readonly<{ from: number; to: number }>,
  operator: "delete" | "change" | "yank",
  register: string,
  replayText: string | undefined,
): boolean {
  controller.writeRegister(
    register,
    { kind: "text", text: text.slice(range.from, range.to), linewise: false },
    operator,
  );
  if (operator === "yank") {
    surface.setSelection(range.from, range.from);
    return true;
  }
  if (!surface.writable) {
    surface.setSelection(range.from, range.from);
    return false;
  }
  const replacement = operator === "change" && replayText !== undefined ? replayText : "";
  const nextText = text.slice(0, range.from) + replacement + text.slice(range.to);
  const nextCaret =
    operator === "change" && replayText === undefined
      ? range.from
      : replacement.length > 0
        ? lastGraphemeStartBefore(nextText, range.from + replacement.length)
        : clampNormalOffset(nextText, range.from);
  return surface.replaceRange(range.from, range.to, replacement, nextCaret);
}

/** Executes a single text-layer VimAction synchronously, returning a VimExecutionOutcome for two-phase confirmation. */
export function executeVimTextAction(action: VimAction, env: VimTextExecutionEnv): VimExecutionOutcome | undefined {
  const { surface, controller, getCharVisual, setCharVisual } = env;
  const snapshot = surface.read();
  const { text } = snapshot;
  const normalHead = clampNormalOffset(text, snapshot.head);

  switch (action.type) {
    case "enter-visual": {
      if (action.linewise) {
        return undefined;
      }
      const next: VimCharVisualRange = { anchor: normalHead, head: normalHead };
      setCharVisual(next);
      applyInclusiveCharVisual(surface, text, next);
      return { applied: true };
    }
    case "visual-swap-anchor": {
      const current = getCharVisual();
      if (current === undefined) {
        return undefined;
      }
      const swapped: VimCharVisualRange = { anchor: current.head, head: current.anchor };
      setCharVisual(swapped);
      applyInclusiveCharVisual(surface, text, swapped);
      return { applied: true };
    }
    case "text-motion": {
      const origin = action.extend ? (getCharVisual()?.head ?? normalHead) : normalHead;
      const res = resolveTextMotion(text, origin, action.motion, action.count);
      if (res === undefined) {
        return { applied: false };
      }
      if (action.extend) {
        const next: VimCharVisualRange = { anchor: getCharVisual()?.anchor ?? normalHead, head: res.offset };
        setCharVisual(next);
        applyInclusiveCharVisual(surface, text, next);
      } else {
        setCharVisual(undefined);
        surface.setSelection(res.offset, res.offset);
      }
      return { applied: true };
    }
    case "select-text-object": {
      const range = resolveTextObject(text, getCharVisual()?.head ?? normalHead, action.object, action.count);
      if (range === undefined || range.from >= range.to) {
        return { applied: false };
      }
      const next: VimCharVisualRange = { anchor: range.from, head: lastGraphemeStartBefore(text, range.to) };
      setCharVisual(next);
      applyInclusiveCharVisual(surface, text, next);
      return { applied: true };
    }
    case "text-operator": {
      const range =
        typeof action.motion === "object" && action.motion.kind === "text-object"
          ? resolveTextObject(text, normalHead, action.motion, action.count)
          : resolveTextMotion(text, normalHead, action.motion, action.count, action.operator)?.range;
      return range === undefined || range.from >= range.to
        ? { applied: false }
        : {
            applied: applyTextOperatorRange(
              surface,
              controller,
              text,
              range,
              action.operator,
              action.register,
              action.replayText,
            ),
          };
    }
    case "visual-operator": {
      if (action.linewise || action.operator === "indent" || action.operator === "outdent") {
        if (!action.linewise) {
          setCharVisual(undefined);
        }
        return undefined;
      }
      const range = resolveVisualSliceRange(text, normalHead, getCharVisual(), action.charCount);
      setCharVisual(undefined);
      if (range === undefined) {
        surface.setSelection(normalHead, normalHead);
        return { applied: false };
      }
      return {
        applied: applyTextOperatorRange(
          surface,
          controller,
          text,
          range,
          action.operator,
          action.register,
          action.replayText,
        ),
        visualCharCount: Math.max(1, countGraphemes(text.slice(range.from, range.to))),
      };
    }
    case "replace-char":
    case "toggle-case":
    case "enter-insert":
    case "paste":
    case "visual-paste":
      return executeTextEditOp(action, text, normalHead, env);
    case "exit-insert": {
      setCharVisual(undefined);
      const landed = text.length === 0 ? 0 : lastGraphemeStartBefore(text, Math.max(1, snapshot.head));
      surface.setSelection(landed, landed);
      return { applied: true };
    }
    case "dismiss-popup":
      return { applied: surface.dismissPopup?.() ?? false };
    case "clear-selection": {
      if (getCharVisual() === undefined) {
        return undefined;
      }
      const landed = clampNormalOffset(text, getCharVisual()!.head);
      setCharVisual(undefined);
      surface.setSelection(landed, landed);
      return { applied: true };
    }
    case "display-vertical-move":
    case "spatial-move":
    case "tree-move":
    case "goto-line":
    case "item-operator":
    case "join-lines":
    case "undo":
    case "redo":
    case "fold":
    case "activate":
    case "region-focus":
      return undefined;
  }
}
