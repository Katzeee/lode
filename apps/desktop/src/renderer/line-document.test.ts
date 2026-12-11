// Purpose: Guards Unicode offsets, inline mark retain deltas, format toggling, and Loro round-tripping at the ProseMirror boundary.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, editText, type NodeId, type OutlineNameRun } from "@lode/core";
import { EditorState, TextSelection } from "prosemirror-state";
import {
  clearFormattingTransaction,
  FORMAT_MARKS,
  inlineAnchorEdit,
  inlineMentionItems,
  lineDelta,
  lineDocument,
  lineSchema,
  selectionFormatSnapshot,
  toggleFormatTransaction,
} from "./line-document.ts";

test("replacing an emoji never splits a surrogate pair", () => {
  const before = lineDocument([{ text: "中文😀English" }]);
  const after = lineDocument([{ text: "中文😁English" }]);
  deepStrictEqual(lineDelta(before, after), [{ retain: 2 }, { delete: 2 }, { insert: "😁" }]);
});

test("an insertion in a marked run carries its mark without rewriting adjacent text", () => {
  const before = lineDocument([{ text: "ab" }, { text: "文", italic: true }, { text: "cd" }]);
  const after = lineDocument([{ text: "ab" }, { text: "中文", italic: true }, { text: "cd" }]);
  deepStrictEqual(lineDelta(before, after), [{ retain: 2 }, { insert: "中", attributes: { italic: true } }]);
});

test("toggling bold, italic, underline, strike, code, and highlight emits retain attribute deltas, round-trips through Lode, and reverts in one Undo", () => {
  const workspace = Workspace.create(1n, { name: "FormatTest" });
  try {
    const node = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, node, [{ insert: "Hello 中文 world" }]);

    for (const format of FORMAT_MARKS) {
      const runsBefore = workspace.readNodeHeader(node).name;
      const docBefore = lineDocument(runsBefore);
      const state = EditorState.create({
        schema: lineSchema,
        doc: docBefore,
        selection: TextSelection.create(docBefore, 7, 9), // "中文"
      });
      const applyTr = toggleFormatTransaction(state, format)!;
      const afterApply = state.apply(applyTr);
      strictEqual(afterApply.selection.from, 7);
      strictEqual(afterApply.selection.to, 9);
      const applyDelta = lineDelta(state.doc, afterApply.doc);
      deepStrictEqual(applyDelta, [{ retain: 6 }, { retain: 2, attributes: { [format]: true } }]);

      workspace.execute(editText, node, applyDelta);
      deepStrictEqual(workspace.readNodeHeader(node).name, [
        { text: "Hello " },
        { text: "中文", [format]: true },
        { text: " world" },
      ]);

      // Single Undo reverts the format cleanly.
      strictEqual(workspace.undo(), true);
      const undoneRuns = workspace.readNodeHeader(node).name;
      deepStrictEqual(lineDocument(undoneRuns).eq(lineDocument([{ text: "Hello 中文 world" }])), true);
      deepStrictEqual(
        undoneRuns.every((run) => FORMAT_MARKS.every((key) => run[key] === undefined)),
        true,
      );
      strictEqual(workspace.redo(), true);

      const removeState = EditorState.create({
        schema: lineSchema,
        doc: afterApply.doc,
        selection: TextSelection.create(afterApply.doc, 7, 9),
      });
      const removeTr = toggleFormatTransaction(removeState, format)!;
      const afterRemove = removeState.apply(removeTr);
      const removeDelta = lineDelta(removeState.doc, afterRemove.doc);
      deepStrictEqual(removeDelta, [{ retain: 6 }, { retain: 2, attributes: { [format]: null } }]);

      workspace.execute(editText, node, removeDelta);
      const clearedRuns = workspace.readNodeHeader(node).name;
      deepStrictEqual(lineDocument(clearedRuns).eq(lineDocument([{ text: "Hello 中文 world" }])), true);
      deepStrictEqual(
        clearedRuns.every((run) => FORMAT_MARKS.every((key) => run[key] === undefined)),
        true,
      );
    }
  } finally {
    workspace.close();
  }
});

test("selectionFormatSnapshot and clearFormattingTransaction inspect marks, clear all formats in one step, and preserve inline anchors", () => {
  const runs: OutlineNameRun[] = [
    { text: "A ", bold: true, underline: true },
    { text: "\uFFFC", ref: "n1" as NodeId, caption: "Ref", bold: true },
    { text: " B", bold: true, highlight: true, strike: true },
  ];
  const doc = lineDocument(runs);

  // Selecting only the inline anchor reports hasText: false (toolbar stays hidden).
  const anchorOnly = EditorState.create({ schema: lineSchema, doc, selection: TextSelection.create(doc, 3, 4) });
  strictEqual(selectionFormatSnapshot(anchorOnly).hasText, false);
  strictEqual(clearFormattingTransaction(anchorOnly), undefined);

  // Selecting across "A [anchor] B": bold covers all text runs, underline/highlight/strike are partial.
  const full = EditorState.create({ schema: lineSchema, doc, selection: TextSelection.create(doc, 1, 6) });
  const snap = selectionFormatSnapshot(full);
  strictEqual(snap.hasText, true);
  strictEqual(snap.hasAnyFormat, true);
  strictEqual(snap.active.bold, true);
  strictEqual(snap.active.underline, false);
  strictEqual(snap.active.highlight, false);

  const clearTr = clearFormattingTransaction(full)!;
  const cleared = full.apply(clearTr);
  strictEqual(cleared.selection.from, 1);
  strictEqual(cleared.selection.to, 6);
  strictEqual(selectionFormatSnapshot(cleared).hasAnyFormat, false);
  // The inline anchor atom itself is preserved untouched.
  strictEqual(cleared.doc.nodeAt(3)?.type.name, "anchor");
  strictEqual(
    cleared.doc.nodeAt(3)?.marks.some((mark) => mark.type.name === "bold"),
    true,
  );
});

test("toggling a mark on a collapsed selection toggles storedMarks for subsequent typing", () => {
  const doc = lineDocument([{ text: "abc" }]);
  const state = EditorState.create({
    schema: lineSchema,
    doc,
    selection: TextSelection.create(doc, 4),
  });
  const on = state.apply(toggleFormatTransaction(state, "bold")!);
  deepStrictEqual(
    on.storedMarks?.map((mark) => mark.type.name),
    ["bold"],
  );
  const off = on.apply(toggleFormatTransaction(on, "bold")!);
  deepStrictEqual(off.storedMarks, []);
});

test("detects inline mention offsets and anchor deletion ranges for deleteText", () => {
  const runs: OutlineNameRun[] = [
    { text: "See " },
    { text: "\uFFFC", ref: "target-1" as NodeId, caption: "Alpha" },
    { text: " now" },
  ];
  deepStrictEqual(inlineMentionItems(runs), [{ offset: 4, ref: "target-1" as NodeId, caption: "Alpha" }]);

  const before = lineDocument(runs);
  const afterDelete = lineDocument([{ text: "See  now" }]);
  deepStrictEqual(inlineAnchorEdit(before, afterDelete), { deleteStart: 4, deleteEnd: 5, insertDelta: [] });

  const afterReplace = lineDocument([{ text: "See Beta now" }]);
  deepStrictEqual(inlineAnchorEdit(before, afterReplace), {
    deleteStart: 4,
    deleteEnd: 5,
    insertDelta: [{ retain: 4 }, { insert: "Beta" }],
  });

  const textOnly = lineDocument([
    { text: "See! " },
    { text: "\uFFFC", ref: "target-1" as NodeId, caption: "Alpha" },
    { text: " now" },
  ]);
  deepStrictEqual(inlineAnchorEdit(before, textOnly), undefined);
});
