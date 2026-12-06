// Purpose: Guards structured block-reference HTML serialization and parsing across plain and escaped labels.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { DocId, NodeId } from "@lode/core";
import { parseReferenceHtml, serializeReferenceHtml } from "./clipboard.ts";

test("serializes and parses a structured node reference payload", () => {
  const reference = { workspace: "doc-1" as DocId, node: "node-abc" as NodeId };
  const html = serializeReferenceHtml(reference, 'Project "Alpha" & <Beta>');
  deepStrictEqual(parseReferenceHtml(html), reference);
});

test("returns undefined for unrelated or malformed clipboard HTML", () => {
  strictEqual(parseReferenceHtml("<p>Plain copied text</p>"), undefined);
  strictEqual(parseReferenceHtml('<span data-lode-ref="not-json">x</span>'), undefined);
  strictEqual(parseReferenceHtml('<span data-lode-ref="{&quot;workspace&quot;:&quot;&quot;}">x</span>'), undefined);
});
