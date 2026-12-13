// Purpose: Executes atomic single-step CRDT indent/outdent shifts and Vim 9.1 row joins across Outline and Table.

import {
  addressKey,
  editLineText,
  indentOccurrences,
  mergeForward,
  outdentOccurrences,
  toggleDone,
  type IndentTarget,
  type MovedOccurrence,
  type NodeAddress,
  type OccurrenceAddress,
  type OutdentTarget,
} from "@lode/core";
import type { VimExecutionOutcome, VimFoldAction } from "@cairn/input/vim";
import { clearSelection, hasSelection, parentPathPrefix } from "./outline-selection.ts";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import type { PaneVimAdapterEnv } from "./vim-pane-ops.ts";
import { capturePaneFocusAnchor, resolvePaneFocusRecovery, resolvePaneTrack } from "./vim-pane-track.ts";
import { pathKeyOf, plainText, runsTextLength, stableAddressKey, type TreeRow } from "./workspace-helpers.ts";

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
  const track = resolvePaneTrack(env.replica, env.getModel(), focusedKey);
  if (track === undefined) {
    return { applied: false };
  }
  // Matches Vim 9.1 `:help J`: `J`, `1J`, and `2J` join 2 total lines (1 merge); `NJ` joins N lines (`N - 1` merges).
  const merges = Math.max(1, count - 1);
  const rows = track.rows.slice(track.currentIndex, track.currentIndex + 1 + merges);
  if (rows.length < 2) {
    return { applied: false };
  }
  const primary = rows[0]!;
  if (!primary.line.canEditName) {
    return { applied: false };
  }
  const joinCaret = env.replica.execute((scope) => {
    let didJoin = false;
    let currentNameLen = runsTextLength(primary.line.name);
    let firstJunction = currentNameLen;
    for (const nextRow of rows.slice(1)) {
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
  if (hasSelection(env.getSelection())) {
    env.setSelection(clearSelection(env.getSelection()));
  }
  env.setFocusedPathKey(primary.pathKey);
  env.directFocus(primary.line.node, joinCaret, undefined, primary.pathKey);
  return { applied: true };
}

export function runPaneFold(
  env: PaneVimAdapterEnv,
  focusedKey: string | undefined,
  foldAction: VimFoldAction,
): boolean {
  const model = env.getModel();
  if (foldAction === "open-all" || foldAction === "close-all") {
    const open = foldAction === "open-all";
    let changed = false;
    for (const entry of model.spine) {
      if (entry.row.canExpand && entry.row.expanded !== open) {
        env.setExpanded(entry.pathKey, open);
        changed = true;
      }
    }
    return changed;
  }
  const entry = focusedKey === undefined ? undefined : model.byPathKey.get(focusedKey);
  if (entry === undefined) {
    return false;
  }
  const { row } = entry;
  if (foldAction === "toggle") {
    if (!row.canExpand) {
      return false;
    }
    env.setExpanded(row.pathKey, !row.expanded);
    return true;
  }
  if (foldAction === "open") {
    if (!row.canExpand || row.expanded) {
      return false;
    }
    env.setExpanded(row.pathKey, true);
    return true;
  }
  if (row.canExpand && row.expanded) {
    env.setExpanded(row.pathKey, false);
    return true;
  }
  if (row.path.length > 2) {
    const parentEntry = model.byPathKey.get(pathKeyOf(row.path.slice(0, -1)));
    if (parentEntry !== undefined) {
      env.setFocusedPathKey(parentEntry.row.pathKey);
      env.focusPath(parentEntry.row.pathKey, 0);
      return true;
    }
  }
  return false;
}

/** Runs Vim Normal `Space` (`activate`): activates a focused aux control or toggles a task row's checkbox. */
export function runPaneActivate(
  env: PaneVimAdapterEnv,
  focusedSiteKey: string | undefined,
  readOnly: boolean,
): boolean {
  if (focusedSiteKey === undefined) {
    return false;
  }
  const model = env.getModel();
  if (model.auxByKey.has(focusedSiteKey)) {
    return env.activateSite?.(focusedSiteKey) ?? false;
  }
  if (readOnly) {
    return false;
  }
  const entry = model.byPathKey.get(focusedSiteKey);
  if (entry === undefined || entry.row.line.kind === "tuple") {
    return false;
  }
  if (!env.replica.readDoneState(entry.row.line.node).showCheckbox) {
    return false;
  }
  env.replica.execute(toggleDone, entry.row.line.node);
  return true;
}

export function runPaneHistorySteps(
  env: PaneVimAdapterEnv,
  liveCaretKey: string | undefined,
  kind: "undo" | "redo",
  count: number,
): boolean {
  const beforeModel = env.getModel();
  const anchor = capturePaneFocusAnchor(env.replica, beforeModel, liveCaretKey);
  let any = false;
  for (let i = 0; i < Math.max(1, count); i++) {
    if (!env.history(kind)) {
      break;
    }
    any = true;
  }
  if (any && anchor !== undefined) {
    const afterModel = env.getModel();
    if (!afterModel.byPathKey.has(anchor.key)) {
      const recovered = resolvePaneFocusRecovery(env.replica, afterModel, anchor);
      if (recovered !== undefined) {
        env.setFocusedPathKey(recovered);
        env.focusPath(recovered, 0);
      }
    }
  }
  return any;
}
