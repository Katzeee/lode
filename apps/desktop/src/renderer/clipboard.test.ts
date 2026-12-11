// Purpose: Guards preservation of ordinary copy and explicit reference intent through clipboard HTML.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { DocId, NodeId } from "@lode/core";
import { parseClipboardRow, serializeClipboardRow } from "./clipboard.ts";

test("keeps a copied row distinguishable from an explicit reference to the same node", () => {
  const source = { workspace: "doc-1" as DocId, node: "node-abc" as NodeId };
  for (const intent of ["copy", "reference"] as const) {
    const item = { intent, source };
    const html = serializeClipboardRow(item, 'Project "Alpha" & <Beta>');
    deepStrictEqual(parseClipboardRow(html), item);
  }
});

test("returns undefined for unrelated or malformed clipboard HTML", () => {
  strictEqual(parseClipboardRow("<p>Plain copied text</p>"), undefined);
  strictEqual(parseClipboardRow('<span data-lode-row="not-json">x</span>'), undefined);
  strictEqual(
    parseClipboardRow('<span data-lode-row=\'{"intent":"other","workspace":"w","node":"n"}\'>x</span>'),
    undefined,
  );
});
