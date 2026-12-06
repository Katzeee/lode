// Purpose: Detects active inline `#tag` triggers from outline name runs and a UTF-16 caret offset.

import type { OutlineNameRun } from "@lode/core";

export type TagTrigger = Readonly<{
  start: number;
  end: number;
  query: string;
}>;

/** Flattens outline runs to a UTF-16 string whose inline anchors occupy one `\uFFFC` unit each. */
export function runsAsUtf16(runs: readonly OutlineNameRun[]): string {
  let out = "";
  for (const run of runs) {
    if (run.caption !== undefined || run.date !== undefined) {
      out += "\uFFFC".repeat(run.text.length);
    } else {
      out += run.text;
    }
  }
  return out;
}

export function detectTagTrigger(runs: readonly OutlineNameRun[], caret: number): TagTrigger | undefined {
  return detectTagTriggerText(runsAsUtf16(runs), caret);
}

export function detectTagTriggerText(text: string, caret: number): TagTrigger | undefined {
  if (caret < 1 || caret > text.length) {
    return undefined;
  }
  let hash = -1;
  for (let index = caret - 1; index >= 0; index--) {
    const char = text[index];
    if (char === "\uFFFC" || char === "\n" || char === "\r") {
      return undefined;
    }
    if (char === "#") {
      hash = index;
      break;
    }
  }
  if (hash < 0) {
    return undefined;
  }
  if (hash > 0 && !/\s/.test(text[hash - 1]!)) {
    return undefined;
  }
  const query = text.slice(hash + 1, caret);
  return query.length > 0 && /^\s/.test(query) ? undefined : { start: hash, end: caret, query };
}
