// Purpose: Guards Unicode offsets and inline mark preservation at the ProseMirror-to-Loro boundary.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { lineDelta, lineDocument } from "./line-document.ts";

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
