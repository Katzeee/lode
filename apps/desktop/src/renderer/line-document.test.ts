// Purpose: Guards Unicode offsets, inline mark retain deltas, format toggling, and Loro round-tripping at the ProseMirror boundary.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Workspace, create, editText, type NodeId, type OutlineNameRun } from "@lode/core";
import { EditorState, TextSelection } from "prosemirror-state";
import {
  inlineAnchorEdit,
  inlineMentionItems,
  lineDelta,
  lineDocument,
  lineSchema,
  toggleFormatTransaction,
  type FormatMark,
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

test("toggling bold, italic, strike, and code emits retain attribute deltas and round-trips through Lode", () => {
  const workspace = Workspace.create(1n, { name: "FormatTest" });
  try {
    const node = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, node, [{ insert: "Hello 中文 world" }]);

    const formats: readonly FormatMark[] = ["bold", "italic", "strike", "code"];
    for (const format of formats) {
      const runsBefore = workspace.readNodeHeader(node).name;
      const docBefore = lineDocument(runsBefore);
      const state = EditorState.create({
        schema: lineSchema,
        doc: docBefore,
        selection: TextSelection.create(docBefore, 7, 9), // "中文"
      });
      const applyTr = toggleFormatTransaction(state, format)!;
      const afterApply = state.apply(applyTr);
      const applyDelta = lineDelta(state.doc, afterApply.doc);
      deepStrictEqual(applyDelta, [{ retain: 6 }, { retain: 2, attributes: { [format]: true } }]);

      workspace.execute(editText, node, applyDelta);
      deepStrictEqual(workspace.readNodeHeader(node).name, [
        { text: "Hello " },
        { text: "中文", [format]: true },
        { text: " world" },
      ]);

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
        clearedRuns.every(
          (run) =>
            run.bold === undefined && run.italic === undefined && run.strike === undefined && run.code === undefined,
        ),
        true,
      );
    }
  } finally {
    workspace.close();
  }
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
