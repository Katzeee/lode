// Purpose: Extracts inline mention and date anchor positions and canonical day ISO dates from outline name runs.

import type { NodeAddress, OutlineNameRun } from "@lode/core/client";
import type { EditorWorkspace } from "./editor-workspace.ts";

export type InlineMentionItem = Readonly<{
  offset: number;
  ref: NodeAddress;
  caption: string;
}>;

export function inlineMentionItems(runs: readonly OutlineNameRun[]): InlineMentionItem[] {
  const items: InlineMentionItem[] = [];
  let offset = 0;
  for (const run of runs) {
    if (run.ref !== undefined) {
      for (let index = 0; index < run.text.length; index++) {
        items.push({ offset: offset + index, ref: run.ref, caption: run.caption });
      }
    }
    offset += run.text.length;
  }
  return items;
}

export type InlineDateItem = Readonly<{
  offset: number;
  date: string;
}>;

export function inlineDateItems(runs: readonly OutlineNameRun[]): InlineDateItem[] {
  const items: InlineDateItem[] = [];
  let offset = 0;
  for (const run of runs) {
    if (run.date !== undefined) {
      for (let index = 0; index < run.text.length; index++) {
        items.push({ offset: offset + index, date: run.date });
      }
    }
    offset += run.text.length;
  }
  return items;
}

export function inlineDateDayIso(date: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}/u.exec(date)?.[0];
}

export function openInlineMention(
  runs: readonly OutlineNameRun[],
  offset: number,
  onOpenNode: (node: NodeAddress) => void,
): void {
  const target = inlineMentionItems(runs).find((item) => item.offset === offset)?.ref;
  if (target !== undefined) {
    onOpenNode(target);
  }
}

export function openInlineDate(
  replica: EditorWorkspace,
  runs: readonly OutlineNameRun[],
  offset: number,
  closing: boolean,
  onOpenNode: (node: NodeAddress) => void,
): void {
  if (closing) {
    return;
  }
  const raw = inlineDateItems(runs).find((entry) => entry.offset === offset)?.date;
  const dayIso = raw === undefined ? undefined : inlineDateDayIso(raw);
  if (dayIso !== undefined) {
    void replica.dispatch({ kind: "findOrCreateJournalPart", date: dayIso, granularity: "day" }).then((node) => {
      if (node !== undefined) {
        onOpenNode(node);
      }
    });
  }
}
