// Purpose: Guards selection formatting toolbar pointer-vs-keyboard reveal timing, sync refresh, dismissal, and viewport placement.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { SelectionFormatState } from "./line-document.ts";
import {
  computeSelectionToolbarPosition,
  dismissSelectionToolbarModel,
  EMPTY_SELECTION_TOOLBAR,
  isAnchorRectVisible,
  revealPendingSelectionToolbar,
  updateSelectionToolbarModel,
  type SelectionToolbarSession,
} from "./selection-toolbar-state.ts";

const PLAIN_FORMATS: SelectionFormatState = {
  hasText: true,
  hasAnyFormat: false,
  active: { bold: false, italic: false, underline: false, strike: false, code: false, highlight: false },
};

const BOLD_FORMATS: SelectionFormatState = {
  hasText: true,
  hasAnyFormat: true,
  active: { bold: true, italic: false, underline: false, strike: false, code: false, highlight: false },
};

function makeSession(editorId: symbol, formats: SelectionFormatState = PLAIN_FORMATS): SelectionToolbarSession {
  return {
    editorId,
    readAnchor: () => ({ left: 100, right: 200, top: 120, bottom: 140 }),
    formats,
    onToggleFormat: () => undefined,
    onClearFormatting: () => undefined,
  };
}

test("pointer selection reveals immediately while keyboard selection stays pending until pointer movement", () => {
  const editorA = Symbol("a");
  const sessionA = makeSession(editorA);

  // Keyboard selection does not flash immediately; it arms a pending reveal for pointer movement.
  let model = updateSelectionToolbarModel(EMPTY_SELECTION_TOOLBAR, sessionA, "keyboard");
  strictEqual(model.visible, undefined);
  strictEqual(model.pending, sessionA);

  // Sync update (e.g. keyboard Mod+B) refreshes pending formats without popping open spontaneously.
  const boldA = makeSession(editorA, BOLD_FORMATS);
  model = updateSelectionToolbarModel(model, boldA, "sync");
  strictEqual(model.visible, undefined);
  strictEqual(model.pending?.formats.active.bold, true);

  // Moving the mouse reveals the pending toolbar with the latest format state.
  model = revealPendingSelectionToolbar(model);
  strictEqual(model.visible, boldA);
  strictEqual(model.pending, undefined);

  // Subsequent keyboard selection changes or sync Undo while already visible stay visible and refresh in place.
  const plainAgain = makeSession(editorA, PLAIN_FORMATS);
  model = updateSelectionToolbarModel(model, plainAgain, "keyboard");
  strictEqual(model.visible, plainAgain);
  model = updateSelectionToolbarModel(model, boldA, "sync");
  strictEqual(model.visible, boldA);

  // Pointer selection reveals immediately even from empty state.
  const pointerModel = updateSelectionToolbarModel(EMPTY_SELECTION_TOOLBAR, sessionA, "pointer");
  strictEqual(pointerModel.visible, sessionA);
  strictEqual(pointerModel.pending, undefined);
});

test("dismissing by editorId only clears matching editor and anchor-only selections stay hidden", () => {
  const editorA = Symbol("a");
  const editorB = Symbol("b");
  const modelA = updateSelectionToolbarModel(EMPTY_SELECTION_TOOLBAR, makeSession(editorA), "pointer");

  // Unrelated editor blur does not dismiss editorA's toolbar.
  strictEqual(dismissSelectionToolbarModel(modelA, editorB).visible?.editorId, editorA);
  strictEqual(dismissSelectionToolbarModel(modelA, editorA).visible, undefined);

  // Anchor-only selection (`hasText: false`) clears the toolbar.
  const noText = makeSession(editorA, { ...PLAIN_FORMATS, hasText: false });
  strictEqual(updateSelectionToolbarModel(modelA, noText, "pointer").visible, undefined);
});

test("computeSelectionToolbarPosition places above selection by default and flips below near top edge", () => {
  deepStrictEqual(
    computeSelectionToolbarPosition(
      { left: 200, right: 300, top: 120, bottom: 140 },
      { width: 200, height: 36 },
      { width: 800, height: 600 },
    ),
    { left: 150, top: 76 },
  );

  // Near top edge: flips below selection and clamps horizontally within viewport margin.
  deepStrictEqual(
    computeSelectionToolbarPosition(
      { left: 10, right: 40, top: 12, bottom: 32 },
      { width: 200, height: 36 },
      { width: 800, height: 600 },
    ),
    { left: 8, top: 40 },
  );

  // Clipping visibility check hides anchors scrolled completely above or below the scroll viewport.
  const clip = { left: 200, right: 1000, top: 60, bottom: 600 };
  strictEqual(isAnchorRectVisible({ left: 260, right: 340, top: 100, bottom: 120 }, clip), true);
  strictEqual(isAnchorRectVisible({ left: 260, right: 340, top: 20, bottom: 60 }, clip), false);
  strictEqual(isAnchorRectVisible({ left: 260, right: 340, top: 600, bottom: 620 }, clip), false);
});
