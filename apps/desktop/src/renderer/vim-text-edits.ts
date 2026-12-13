// Purpose: Executes characterwise Vim text edit actions (replace, toggle-case, enter-insert, paste, visual-paste) on a VimTextSurface.

import {
  clampNormalOffset,
  DEFAULT_VIM_REGISTER,
  resolveTextMotion,
  type VimAction,
  type VimController,
  type VimExecutionOutcome,
} from "@cairn/input/vim";
import {
  countGraphemes,
  exactGraphemeSpan,
  graphemeEndAt,
  lastGraphemeStartBefore,
  type VimCharVisualRange,
  type VimItemRegisterPayload,
  type VimTextSurface,
} from "./vim-surface.ts";

export type VimTextExecutionEnv = Readonly<{
  surface: VimTextSurface;
  controller: VimController<VimItemRegisterPayload>;
  getCharVisual: () => VimCharVisualRange | undefined;
  setCharVisual: (next: VimCharVisualRange | undefined) => void;
}>;

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function toggleGraphemeCase(segment: string): string {
  const lower = segment.toLowerCase();
  const upper = segment.toUpperCase();
  if (segment === lower && segment !== upper) {
    return upper;
  }
  return segment === upper && segment !== lower ? lower : segment;
}

export function resolveVisualSliceRange(
  text: string,
  head: number,
  charVisual: VimCharVisualRange | undefined,
  replayCharCount: number | undefined,
): Readonly<{ from: number; to: number }> | undefined {
  if (text.length === 0) {
    return undefined;
  }
  if (charVisual !== undefined) {
    const from = clampNormalOffset(text, Math.min(charVisual.anchor, charVisual.head));
    const to = graphemeEndAt(text, Math.max(charVisual.anchor, charVisual.head));
    return from < to ? { from, to } : undefined;
  }
  const resolved = resolveTextMotion(text, head, "right", replayCharCount ?? 1, "delete");
  return resolved !== undefined && resolved.range.from < resolved.range.to ? resolved.range : undefined;
}

export function executeTextEditOp(
  action: Extract<VimAction, { type: "replace-char" | "toggle-case" | "enter-insert" | "paste" | "visual-paste" }>,
  text: string,
  normalHead: number,
  env: VimTextExecutionEnv,
): VimExecutionOutcome | undefined {
  const { surface, controller, getCharVisual, setCharVisual } = env;
  if (action.type === "replace-char") {
    const span = surface.writable ? exactGraphemeSpan(text, normalHead, action.count) : undefined;
    if (span === undefined) {
      return { applied: false };
    }
    const replacement = action.char.repeat(action.count);
    const nextText = text.slice(0, span.from) + replacement + text.slice(span.to);
    return {
      applied: surface.replaceRange(
        span.from,
        span.to,
        replacement,
        lastGraphemeStartBefore(nextText, span.from + replacement.length),
      ),
    };
  }
  if (action.type === "toggle-case") {
    const resolved =
      surface.writable && text.length > 0
        ? resolveTextMotion(text, normalHead, "right", action.count, "delete")
        : undefined;
    if (resolved === undefined || resolved.range.from >= resolved.range.to) {
      return { applied: false };
    }
    const { from, to } = resolved.range;
    let toggled = "";
    for (const seg of GRAPHEME_SEGMENTER.segment(text.slice(from, to))) {
      toggled += toggleGraphemeCase(seg.segment);
    }
    const nextText = text.slice(0, from) + toggled + text.slice(to);
    return { applied: surface.replaceRange(from, to, toggled, clampNormalOffset(nextText, from + toggled.length)) };
  }
  if (action.type === "enter-insert") {
    if (action.placement === "open-below" || action.placement === "open-above") {
      return undefined;
    }
    if (!surface.writable) {
      return { applied: false };
    }
    const offset =
      action.placement === "after"
        ? text.length === 0
          ? 0
          : graphemeEndAt(text, normalHead)
        : action.placement === "line-start"
          ? (resolveTextMotion(text, 0, "first-non-blank", 1)?.offset ?? 0)
          : action.placement === "line-end"
            ? text.length
            : normalHead;
    setCharVisual(undefined);
    if (action.replayText !== undefined) {
      const inserted = action.replayText.repeat(action.count);
      if (inserted.length === 0) {
        surface.setSelection(clampNormalOffset(text, offset), clampNormalOffset(text, offset));
        return { applied: true };
      }
      const nextText = text.slice(0, offset) + inserted + text.slice(offset);
      return {
        applied: surface.replaceRange(
          offset,
          offset,
          inserted,
          lastGraphemeStartBefore(nextText, offset + inserted.length),
        ),
      };
    }
    surface.setSelection(offset, offset);
    return { applied: true };
  }
  if (action.type === "paste") {
    const entry = controller.readRegister(action.register);
    if (entry?.kind !== "text") {
      return undefined;
    }
    if (!surface.writable || entry.text.length === 0) {
      return { applied: false };
    }
    const at = action.placement === "before" ? normalHead : text.length === 0 ? 0 : graphemeEndAt(text, normalHead);
    const inserted = entry.text.repeat(action.count);
    const nextText = text.slice(0, at) + inserted + text.slice(at);
    return { applied: surface.replaceRange(at, at, inserted, lastGraphemeStartBefore(nextText, at + inserted.length)) };
  }
  if (action.linewise) {
    return undefined;
  }
  const entry = controller.readRegister(action.register);
  const range =
    entry?.kind === "text" && surface.writable
      ? resolveVisualSliceRange(text, normalHead, getCharVisual(), action.charCount)
      : undefined;
  setCharVisual(undefined);
  if (entry?.kind !== "text" || range === undefined) {
    return { applied: false };
  }
  const overwritten = text.slice(range.from, range.to);
  const visualCharCount = Math.max(1, countGraphemes(overwritten));
  if (!action.preserveRegister) {
    controller.writeRegister(DEFAULT_VIM_REGISTER, { kind: "text", text: overwritten, linewise: false }, "delete");
  }
  const inserted = entry.text.repeat(action.count);
  const nextText = text.slice(0, range.from) + inserted + text.slice(range.to);
  const nextCaret =
    inserted.length > 0
      ? lastGraphemeStartBefore(nextText, range.from + inserted.length)
      : clampNormalOffset(nextText, range.from);
  return { applied: surface.replaceRange(range.from, range.to, inserted, nextCaret), visualCharCount };
}
