// Purpose: Guards preservation of ordinary copy and explicit reference intent through clipboard HTML.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { create, editText, type DocId, type NodeId } from "@lode/core";
import { parseClipboardRows, serializeClipboardRows, writeCopiedRows, type OutlineClipboard } from "./clipboard.ts";
import { resolveTopLevelRows, selectPathRange } from "./outline-selection.ts";
import { createTestEditorWorkspace } from "./test-editor-transport.ts";

test("preserves an ordered copy including a projection and distinguishes explicit references", () => {
  const workspace = "doc-1" as DocId;
  const node = "node-abc" as NodeId;
  const instance = "instance" as NodeId;
  const copy: OutlineClipboard = {
    intent: "copy",
    source: { workspace, nodes: [{ instance, root: node, source: node, mode: "template" }, node] },
  };
  const reference: OutlineClipboard = { intent: "reference", source: { workspace, node } };
  for (const item of [copy, reference]) {
    deepStrictEqual(parseClipboardRows(serializeClipboardRows(item, 'Project "Alpha" & <Beta>')), item);
  }
});

test("returns undefined for unrelated or malformed clipboard HTML", () => {
  strictEqual(parseClipboardRows("<p>Plain copied text</p>"), undefined);
  strictEqual(parseClipboardRows('<span data-lode-row="not-json">x</span>'), undefined);
  strictEqual(
    parseClipboardRows(
      '<span data-lode-row=\'{"intent":"copy","source":{"workspace":"w","nodes":[{"mode":"template"}]}}\'>x</span>',
    ),
    undefined,
  );
});

test("copy writes the top-level selection in visible order, excluding an already-selected row's child", () => {
  const { workspace: replica, editor, buildTree, close } = createTestEditorWorkspace("Copy");
  try {
    const { home } = replica.system;
    const named = (parent: NodeId, label: string) => {
      const node = replica.execute(create, parent)!;
      replica.execute(editText, node, [{ insert: label }]);
      return node;
    };
    const a = named(home, "A");
    named(a, "Nested");
    const b = named(home, "B");
    const { visible } = buildTree(home, { expanded: new Map([[`${home}/${a}`, true]]) });
    const selection = selectPathRange(visible, visible[2]!.pathKey, visible[0]!.pathKey);
    const selected = resolveTopLevelRows(selection, visible);
    const data = new Map<string, string>();
    let prevented = false;
    const handled = writeCopiedRows(
      {
        clipboardData: { setData: (kind, value) => void data.set(kind, value) },
        preventDefault: () => {
          prevented = true;
        },
      },
      editor,
      selected,
      visible[2],
    );
    strictEqual(handled && prevented, true);
    strictEqual(data.get("text/plain"), "A\nB");
    deepStrictEqual(parseClipboardRows(data.get("text/html")!), {
      intent: "copy",
      source: { workspace: replica.id, nodes: [a, b] },
    });
  } finally {
    close();
  }
});
