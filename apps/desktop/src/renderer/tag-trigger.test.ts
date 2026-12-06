// Purpose: Guards inline `#tag` trigger detection across line starts, spaces, CJK text, and inline mention offsets.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { NodeId, OutlineNameRun } from "@lode/core";
import { detectTagTrigger } from "./tag-trigger.ts";

test("detects `#` at line start and after whitespace with English and CJK queries", () => {
  deepStrictEqual(detectTagTrigger([{ text: "#" }], 1), { start: 0, end: 1, query: "" });
  deepStrictEqual(detectTagTrigger([{ text: "#会议" }], 3), { start: 0, end: 3, query: "会议" });
  deepStrictEqual(detectTagTrigger([{ text: "Review #project plan" }], 20), {
    start: 7,
    end: 20,
    query: "project plan",
  });
});

test("ignores `#` inside words, with leading space, or separated by an inline mention", () => {
  strictEqual(detectTagTrigger([{ text: "foo#bar" }], 7), undefined);
  strictEqual(detectTagTrigger([{ text: "# heading" }], 9), undefined);
  strictEqual(detectTagTrigger([{ text: "#tag" }], 0), undefined);
  const withMention: OutlineNameRun[] = [
    { text: "#pre " },
    { text: "\uFFFC", ref: "n1" as NodeId, caption: "Target" },
    { text: " tail" },
  ];
  strictEqual(detectTagTrigger(withMention, 11), undefined);
});

test("preserves exact UTF-16 offsets after an inline mention anchor", () => {
  const runs: OutlineNameRun[] = [
    { text: "See " },
    { text: "\uFFFC", ref: "n1" as NodeId, caption: "Very Long Caption" },
    { text: " #day" },
  ];
  // "See " (4) + anchor (1) + " " (1) = 6, "#day" spans [6, 10)
  deepStrictEqual(detectTagTrigger(runs, 10), { start: 6, end: 10, query: "day" });
});
