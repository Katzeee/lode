// Purpose: Implements the DOM-free visibility and positioning state machine for the floating text selection toolbar, matching the reference system's pointer-vs-keyboard reveal rules.

import type { FormatMark, SelectionFormatState } from "./line-document.ts";

export type SelectionAnchorRect = Readonly<{
  left: number;
  right: number;
  top: number;
  bottom: number;
}>;

export type SelectionToolbarSession = Readonly<{
  editorId: symbol;
  readAnchor: () => SelectionAnchorRect | undefined;
  formats: SelectionFormatState;
  onToggleFormat: (format: FormatMark) => void;
  onClearFormatting: () => void;
}>;

export type SelectionToolbarModality = "pointer" | "keyboard" | "sync";

export type SelectionToolbarModel = Readonly<{
  visible: SelectionToolbarSession | undefined;
  pending: SelectionToolbarSession | undefined;
}>;

export const EMPTY_SELECTION_TOOLBAR: SelectionToolbarModel = {
  visible: undefined,
  pending: undefined,
};

/**
 * Matches the reference system (`h$` / `onSelectedRange`):
 * - Pointer selection (`mouseup`) shows immediately.
 * - Keyboard selection stays pending until the pointer moves, unless already open for the same editor.
 * - Sync updates refresh an open or pending toolbar for the same editor without spontaneously revealing it.
 */
export function updateSelectionToolbarModel(
  model: SelectionToolbarModel,
  next: SelectionToolbarSession | undefined,
  modality: SelectionToolbarModality,
): SelectionToolbarModel {
  if (next === undefined || !next.formats.hasText) {
    return EMPTY_SELECTION_TOOLBAR;
  }
  if (modality === "pointer") {
    return { visible: next, pending: undefined };
  }
  if (modality === "keyboard") {
    return model.visible?.editorId === next.editorId
      ? { visible: next, pending: undefined }
      : { visible: undefined, pending: next };
  }
  if (model.visible?.editorId === next.editorId) {
    return { visible: next, pending: undefined };
  }
  return model.pending?.editorId === next.editorId ? { visible: undefined, pending: next } : model;
}

export function revealPendingSelectionToolbar(model: SelectionToolbarModel): SelectionToolbarModel {
  return model.pending === undefined ? model : { visible: model.pending, pending: undefined };
}

export function dismissSelectionToolbarModel(model: SelectionToolbarModel, editorId?: symbol): SelectionToolbarModel {
  if (editorId === undefined) {
    return model.visible === undefined && model.pending === undefined ? model : EMPTY_SELECTION_TOOLBAR;
  }
  const visible = model.visible?.editorId === editorId ? undefined : model.visible;
  const pending = model.pending?.editorId === editorId ? undefined : model.pending;
  return visible === model.visible && pending === model.pending ? model : { visible, pending };
}

/** True when any part of `anchor` intersects the visible clipping container `clip`. */
export function isAnchorRectVisible(anchor: SelectionAnchorRect, clip: SelectionAnchorRect): boolean {
  return anchor.bottom > clip.top && anchor.top < clip.bottom && anchor.right > clip.left && anchor.left < clip.right;
}

export function computeSelectionToolbarPosition(
  anchor: SelectionAnchorRect,
  panel: Readonly<{ width: number; height: number }>,
  viewport: Readonly<{ width: number; height: number }>,
  margin = 8,
  gap = 8,
): Readonly<{ left: number; top: number }> {
  const center = (anchor.left + anchor.right) / 2;
  const left = Math.max(margin, Math.min(center - panel.width / 2, viewport.width - panel.width - margin));
  const above = anchor.top - panel.height - gap;
  const below = anchor.bottom + gap;
  const top = above >= margin ? above : Math.min(below, Math.max(margin, viewport.height - panel.height - margin));
  return { left, top };
}
