// Purpose: Resolves Pane Vim row ranges and executes atomic single-step CRDT indent/outdent shifts across Outline and Table.

import {
  addressKey,
  editLineText,
  indentOccurrences,
  mergeForward,
  outdentOccurrences,
  type IndentTarget,
  type MovedOccurrence,
  type NodeAddress,
  type OccurrenceAddress,
  type OutdentTarget,
  type Workspace,
} from "@lode/core";
import type { VimAction, VimExecutionOutcome } from "@cairn/input/vim";
import { nextNonDescendant } from "./outline-batch-actions.ts";
import {
  clearSelection,
  parentPathPrefix,
  pruneSelection,
  resolveSelectedRows,
  type OutlineSelection,
} from "./outline-selection.ts";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import type { PaneVimAdapterEnv } from "./vim-pane-ops.ts";
import type { VimItemRegisterPayload } from "./vim-surface.ts";
import { pathKeyOf, plainText, runsTextLength, stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

export function resolveFocusedSpineIndex(model: PaneNavigationModel, focusedKey: string | undefined): number {
  if (focusedKey === undefined) {
    return model.spine.length > 0 ? 0 : -1;
  }
  const entry = model.byPathKey.get(focusedKey);
  if (entry?.spineIndex !== undefined) {
    return entry.spineIndex;
  }
  return entry?.hostRowPathKey === undefined ? -1 : (model.byPathKey.get(entry.hostRowPathKey)?.spineIndex ?? -1);
}

export function toRegisterPayload(replica: Workspace, rows: readonly TreeRow[]): VimItemRegisterPayload {
  return rows.map((row) => ({ workspaceId: replica.id, node: row.line.node, text: plainText(row.line.name) }));
}

export function topLevelRowsOf(rows: readonly TreeRow[]): readonly TreeRow[] {
  if (rows.length <= 1) {
    return rows;
  }
  const selectedKeys = new Set(rows.map((row) => row.pathKey));
  return rows.filter((row) => {
    for (let len = 1; len < row.path.length; len++) {
      if (selectedKeys.has(pathKeyOf(row.path.slice(0, len)))) {
        return false;
      }
    }
    return true;
  });
}

export function resolveRowsForItemOperator(
  model: PaneNavigationModel,
  focusedKey: string | undefined,
  action: Extract<VimAction, { type: "item-operator" }>,
): readonly TreeRow[] {
  const { spine } = model;
  const startIdx = resolveFocusedSpineIndex(model, focusedKey);
  if (spine.length === 0 || startIdx < 0) {
    return [];
  }
  if (action.scope === "current") {
    return spine.slice(startIdx, Math.min(spine.length, startIdx + Math.max(1, action.count))).map((e) => e.row);
  }
  let targetIdx = startIdx;
  switch (action.motion) {
    case "down":
      targetIdx = Math.min(spine.length - 1, startIdx + Math.max(1, action.count));
      break;
    case "up":
      targetIdx = Math.max(0, startIdx - Math.max(1, action.count));
      break;
    case "first":
      targetIdx = 0;
      break;
    case "last":
      targetIdx = spine.length - 1;
      break;
    case "line":
      targetIdx = Math.max(0, Math.min(spine.length - 1, (action.line ?? 1) - 1));
      break;
    case undefined:
      break;
  }
  return spine.slice(Math.min(startIdx, targetIdx), Math.max(startIdx, targetIdx) + 1).map((e) => e.row);
}

export function resolveRowsForVisualAction(
  model: PaneNavigationModel,
  selection: OutlineSelection,
  focusedKey: string | undefined,
  replayLineCount: number | undefined,
): Readonly<{ rows: readonly TreeRow[]; visualLineCount: number }> {
  const allRows = model.all.map((entry) => entry.row);
  const selected = resolveSelectedRows(pruneSelection(selection, allRows), allRows);
  if (selected.length > 0) {
    return { rows: selected, visualLineCount: selected.length };
  }
  const startIdx = resolveFocusedSpineIndex(model, focusedKey);
  if (startIdx < 0 || model.spine.length === 0) {
    return { rows: [], visualLineCount: 0 };
  }
  const rows = model.spine
    .slice(startIdx, Math.min(model.spine.length, startIdx + Math.max(1, replayLineCount ?? 1)))
    .map((e) => e.row);
  return { rows, visualLineCount: rows.length };
}

export function resolvePostDeleteTarget(
  model: PaneNavigationModel,
  deletedTopLevel: readonly TreeRow[],
): TreeRow | undefined {
  const spineRows = model.spine.map((entry) => entry.row);
  const indexByPath = new Map(spineRows.map((row, index) => [row.pathKey, index]));
  const first = deletedTopLevel[0]!;
  const last = deletedTopLevel.at(-1)!;
  const firstIndex = indexByPath.get(first.pathKey) ?? -1;
  const lastIndex = indexByPath.get(last.pathKey) ?? -1;
  return (
    nextNonDescendant(spineRows, lastIndex, last.depth, last.pathKey) ??
    (firstIndex > 0 ? spineRows[firstIndex - 1] : undefined)
  );
}

function ancestorChainForRow(model: PaneNavigationModel, paneRoot: NodeAddress, row: TreeRow): NodeAddress[] {
  const chain: NodeAddress[] = [paneRoot];
  for (let len = 2; len < row.path.length; len++) {
    const entry = model.byPathKey.get(pathKeyOf(row.path.slice(0, len)));
    if (entry !== undefined) {
      chain.push(entry.row.line.node);
    }
  }
  if (chain.length === 0 || addressKey(chain.at(-1)!) !== addressKey(row.line.parent)) {
    chain.push(row.line.parent);
  }
  return chain;
}

export function runPaneShift(
  env: PaneVimAdapterEnv,
  model: PaneNavigationModel,
  topLevel: readonly TreeRow[],
  operator: "indent" | "outdent",
  repeats: number,
  visualLineCount: number | undefined,
): VimExecutionOutcome {
  const moveSteps: (readonly MovedOccurrence[])[] = [];
  env.replica.execute((scope) => {
    if (operator === "indent") {
      let currentTargets: readonly (OccurrenceAddress | IndentTarget)[] = topLevel.map((row) => ({
        at: row.line,
        above: row.previousSibling === undefined ? null : row.previousSibling.node,
        aboveExpanded: row.previousSiblingExpanded,
      }));
      for (let step = 0; step < repeats; step++) {
        const moved = indentOccurrences(scope, currentTargets);
        if (moved.length === 0) {
          break;
        }
        moveSteps.push(moved);
        currentTargets = moved.map((entry) => entry.to);
      }
    } else {
      const chains = new Map<string, NodeAddress[]>(
        topLevel.map((row) => [
          `${addressKey(row.line.parent)}=>${addressKey(row.line.node)}`,
          ancestorChainForRow(model, env.paneRoot, row),
        ]),
      );
      let currentTargets: readonly OutdentTarget[] = topLevel.flatMap((row) =>
        row.grandparent === undefined ? [] : [{ at: row.line, grandparent: row.grandparent }],
      );
      for (let step = 0; step < repeats && currentTargets.length > 0; step++) {
        const moved = outdentOccurrences(scope, currentTargets);
        if (moved.length === 0) {
          break;
        }
        moveSteps.push(moved);
        const nextTargets: OutdentTarget[] = [];
        for (const entry of moved) {
          const prevChain = chains.get(`${addressKey(entry.from.parent)}=>${addressKey(entry.from.node)}`);
          if (prevChain !== undefined && entry.effect === "moved") {
            const nextChain = prevChain.slice(0, -1);
            chains.set(`${addressKey(entry.to.parent)}=>${addressKey(entry.to.node)}`, nextChain);
            const nextGrandparent = nextChain.at(-2);
            if (nextGrandparent !== undefined) {
              nextTargets.push({ at: entry.to, grandparent: nextGrandparent });
            }
          }
        }
        currentTargets = nextTargets;
      }
    }
  });
  if (moveSteps.length === 0) {
    return { applied: false };
  }
  const pathByOcc = new Map<string, string>(
    topLevel.map((row) => [`${addressKey(row.line.parent)}=>${addressKey(row.line.node)}`, row.pathKey]),
  );
  let finalFocusPath: string | undefined;
  let finalFocusNode: NodeAddress | undefined;
  for (const moved of moveSteps) {
    for (const entry of moved) {
      const prevPath = pathByOcc.get(`${addressKey(entry.from.parent)}=>${addressKey(entry.from.node)}`);
      if (prevPath !== undefined && entry.effect === "moved") {
        let nextPath: string;
        if (operator === "indent") {
          const newParentPath = `${parentPathPrefix(prevPath)}/${stableAddressKey(env.replica, entry.to.parent)}`;
          env.setExpanded(newParentPath, true);
          nextPath = `${newParentPath}/${stableAddressKey(env.replica, entry.to.node)}`;
        } else {
          nextPath = `${parentPathPrefix(parentPathPrefix(prevPath))}/${stableAddressKey(env.replica, entry.to.node)}`;
        }
        pathByOcc.set(`${addressKey(entry.to.parent)}=>${addressKey(entry.to.node)}`, nextPath);
        finalFocusPath = nextPath;
        finalFocusNode = entry.to.node;
      }
    }
  }
  env.setSelection(clearSelection(env.getSelection()));
  if (finalFocusNode !== undefined && finalFocusPath !== undefined) {
    env.setFocusedPathKey(finalFocusPath);
    env.directFocus(finalFocusNode, 0, undefined, finalFocusPath);
  }
  return visualLineCount === undefined ? { applied: true } : { applied: true, visualLineCount };
}

export function runPaneJoinRows(
  env: PaneVimAdapterEnv,
  focusedKey: string | undefined,
  count: number,
): VimExecutionOutcome {
  const model = env.getModel();
  const startIdx = resolveFocusedSpineIndex(model, focusedKey);
  if (startIdx < 0 || startIdx + 1 >= model.spine.length) {
    return { applied: false };
  }
  const primary = model.spine[startIdx]!.row;
  if (!primary.line.canEditName) {
    return { applied: false };
  }
  const joinCaret = env.replica.execute((scope) => {
    let didJoin = false;
    let currentNameLen = runsTextLength(primary.line.name);
    let firstJunction = currentNameLen;
    for (let i = 1; i <= Math.max(1, count) && startIdx + i < model.spine.length; i++) {
      const nextRow = model.spine[startIdx + i]!.row;
      const nextText = plainText(nextRow.line.name);
      if (!mergeForward(scope, primary.line, nextRow.line.node, primary.expanded)) {
        break;
      }
      if (currentNameLen > 0 && nextText.length > 0) {
        editLineText(scope, primary.line, [{ retain: currentNameLen }, { insert: " " }]);
        if (!didJoin) {
          firstJunction = currentNameLen;
        }
        currentNameLen += 1;
      } else if (!didJoin) {
        firstJunction = currentNameLen;
      }
      currentNameLen += nextText.length;
      didJoin = true;
    }
    return didJoin ? firstJunction : undefined;
  });
  if (joinCaret === undefined) {
    return { applied: false };
  }
  env.setFocusedPathKey(primary.pathKey);
  env.directFocus(primary.line.node, joinCaret, undefined, primary.pathKey);
  return { applied: true };
}
