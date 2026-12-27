// Purpose: Executes single-row and multi-selection outline batch operations via daemon EditorCommands with exact path selection remapping.

import { addressKey, type IndentTarget, type MoveTarget, type OutdentTarget } from "@lode/core/client";
import type { EditorMovedOccurrenceResult } from "@lode/daemon/editor-contract";
import type { LineRange } from "./line-editor.tsx";
import type { ActionContext } from "./outline-actions.ts";
import { parentPathPrefix, remapMovedSelectionPaths } from "./outline-selection.ts";
import { runsTextLength, type TreeRow } from "./workspace-helpers.ts";

export function nextNonDescendant(
  visible: readonly TreeRow[],
  index: number,
  depth: number,
  ancestorPathKey?: string,
): TreeRow | undefined {
  if (index < 0) {
    return undefined;
  }
  const prefix = ancestorPathKey === undefined ? undefined : `${ancestorPathKey}/`;
  for (let i = index + 1; i < visible.length; i++) {
    const candidate = visible[i];
    if (
      candidate !== undefined &&
      candidate.depth <= depth &&
      (prefix === undefined || !candidate.pathKey.startsWith(prefix))
    ) {
      return candidate;
    }
  }
  return undefined;
}

function restoreAfterStructuralMove(
  rows: readonly TreeRow[],
  moved: readonly EditorMovedOccurrenceResult[],
  kind: "indent" | "outdent" | "move",
  context: ActionContext,
  range?: LineRange,
): void {
  if (context.selectedTopLevel.length > 0 && context.selection !== undefined) {
    context.onRetainSelectionPaths?.(remapMovedSelectionPaths(context.selection, rows, moved, kind));
  } else if (range !== undefined && rows.length === 1 && moved[0] !== undefined) {
    const row = rows[0]!;
    const entry = moved[0];
    if (entry.effect === "referenced") {
      context.directFocus(entry.from.node, range.start, range.end, row.pathKey);
      return;
    }
    const parentPrefix = parentPathPrefix(row.pathKey);
    const toNodeKey = entry.toNodeKey;
    const targetPathKey =
      kind === "move"
        ? `${parentPrefix}/${toNodeKey}`
        : kind === "indent"
          ? `${parentPrefix}/${entry.toParentKey}/${toNodeKey}`
          : `${parentPathPrefix(parentPrefix)}/${toNodeKey}`;
    context.directFocus(entry.to.node, range.start, range.end, targetPathKey);
  }
}

export function runBatchIndent(rows: readonly TreeRow[], context: ActionContext, range?: LineRange): boolean {
  if (rows.length === 0) {
    return false;
  }
  const { replica, setExpanded } = context;
  const targets: IndentTarget[] = rows.map((row) => ({
    at: row.line,
    above: row.previousSibling === undefined ? null : row.previousSibling.node,
    aboveExpanded: row.previousSiblingExpanded,
  }));
  void replica.dispatch({ kind: "indentOccurrences", targets }).then((moved) => {
    if (moved === undefined || moved.length === 0) {
      return;
    }
    const movedByOccurrence = new Map<string, EditorMovedOccurrenceResult>(
      moved.map((entry) => [`${addressKey(entry.from.parent)}=>${addressKey(entry.from.node)}`, entry]),
    );
    for (const row of rows) {
      const match = movedByOccurrence.get(`${addressKey(row.line.parent)}=>${addressKey(row.line.node)}`);
      if (match !== undefined) {
        setExpanded(`${parentPathPrefix(row.pathKey)}/${match.toParentKey}`, true);
      }
    }
    restoreAfterStructuralMove(rows, moved, "indent", context, range);
  });
  return true;
}

export function runBatchOutdent(rows: readonly TreeRow[], context: ActionContext, range?: LineRange): boolean {
  const targets: OutdentTarget[] = rows.flatMap((row) =>
    row.grandparent === undefined ? [] : [{ at: row.line, grandparent: row.grandparent }],
  );
  if (targets.length === 0) {
    return false;
  }
  void context.replica.dispatch({ kind: "outdentOccurrences", targets }).then((moved) => {
    if (moved !== undefined && moved.length > 0) {
      restoreAfterStructuralMove(rows, moved, "outdent", context, range);
    }
  });
  return true;
}

export function runBatchMove(
  rows: readonly TreeRow[],
  direction: "up" | "down",
  context: ActionContext,
  range?: LineRange,
): boolean {
  if (rows.length === 0) {
    return false;
  }
  const targets: MoveTarget[] = rows.map((row) => ({
    at: row.line,
    neighbor: (direction === "up" ? row.previousSibling : row.nextSibling)?.node ?? null,
  }));
  const kind = direction === "up" ? "moveOccurrencesUp" : "moveOccurrencesDown";
  void context.replica.dispatch({ kind, targets }).then((moved) => {
    if (moved !== undefined && moved.length > 0) {
      restoreAfterStructuralMove(rows, moved, "move", context, range);
    }
  });
  return true;
}

export function runBatchDelete(rows: readonly TreeRow[], context: ActionContext): boolean {
  if (rows.length === 0) {
    return false;
  }
  const { replica, visible, visibleIndex, selectedTopLevel, directFocus, onClearSelection } = context;
  const first = rows[0]!;
  const last = rows.at(-1)!;
  const firstIndex = visibleIndex.get(first.pathKey) ?? visibleIndex.get(first.key) ?? -1;
  const lastIndex = visibleIndex.get(last.pathKey) ?? visibleIndex.get(last.key) ?? -1;
  const previous = firstIndex > 0 ? visible[firstIndex - 1] : undefined;
  const next = nextNonDescendant(visible, lastIndex, last.depth, last.pathKey);
  const target = previous ?? next;
  const caret = previous === undefined ? 0 : runsTextLength(previous.line.name);
  void replica.dispatch({ kind: "deleteOccurrences", lines: rows.map((row) => row.line) }).then((changed) => {
    if (changed) {
      if (selectedTopLevel.length > 0) {
        onClearSelection?.();
      }
      if (target !== undefined) {
        directFocus(target.line.node, caret, undefined, target.pathKey);
      }
    }
  });
  return true;
}
