// Purpose: Executes atomic single-step daemon indent/outdent shifts, Vim 9.1 row joins, folds, and history steps across Outline and Table.

import { addressKey, type IndentTarget, type NodeAddress } from "@lode/core/client";
import type { VimExecutionOutcome, VimFoldAction } from "@cairn/input/vim";
import { clearSelection, hasSelection, parentPathPrefix } from "./outline-selection.ts";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import type { PaneVimAdapterEnv } from "./vim-pane-ops.ts";
import { capturePaneFocusAnchor, resolvePaneFocusRecovery, resolvePaneTrack } from "./vim-pane-track.ts";
import { pathKeyOf, type TreeRow } from "./workspace-helpers.ts";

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
  const indentTargets: readonly IndentTarget[] | undefined =
    operator === "indent"
      ? topLevel.map((row) => ({
          at: { parent: row.line.parent, node: row.line.node },
          above: row.previousSibling === undefined ? null : row.previousSibling.node,
          aboveExpanded: row.previousSiblingExpanded,
        }))
      : undefined;
  const outdentTargets =
    operator === "outdent"
      ? topLevel.flatMap((row) =>
          row.grandparent === undefined
            ? []
            : [
                {
                  at: { parent: row.line.parent, node: row.line.node },
                  grandparent: row.grandparent,
                  ancestorChain: ancestorChainForRow(model, env.paneRoot, row),
                },
              ],
        )
      : undefined;

  if (
    (operator === "indent" && (indentTargets === undefined || indentTargets.length === 0)) ||
    (operator === "outdent" && (outdentTargets === undefined || outdentTargets.length === 0))
  ) {
    return { applied: false };
  }

  const pathByOcc = new Map<string, string>(
    topLevel.map((row) => [`${addressKey(row.line.parent)}=>${addressKey(row.line.node)}`, row.pathKey]),
  );

  env.setSelection(clearSelection(env.getSelection()));
  void env.replica
    .dispatch({
      kind: "vimShiftRows",
      operator,
      repeats,
      ...(indentTargets !== undefined ? { indentTargets } : {}),
      ...(outdentTargets !== undefined ? { outdentTargets } : {}),
    })
    .then((moveSteps) => {
      if (moveSteps === undefined || moveSteps.length === 0) {
        return;
      }
      let finalFocusPath: string | undefined;
      let finalFocusNode: NodeAddress | undefined;
      for (const moved of moveSteps) {
        for (const entry of moved) {
          const prevPath = pathByOcc.get(`${addressKey(entry.from.parent)}=>${addressKey(entry.from.node)}`);
          if (prevPath !== undefined && entry.effect === "moved") {
            let nextPath: string;
            if (operator === "indent") {
              const newParentPath = `${parentPathPrefix(prevPath)}/${entry.toParentKey}`;
              env.setExpanded(newParentPath, true);
              nextPath = `${newParentPath}/${entry.toNodeKey}`;
            } else {
              nextPath = `${parentPathPrefix(parentPathPrefix(prevPath))}/${entry.toNodeKey}`;
            }
            pathByOcc.set(`${addressKey(entry.to.parent)}=>${addressKey(entry.to.node)}`, nextPath);
            finalFocusPath = nextPath;
            finalFocusNode = entry.to.node;
          }
        }
      }
      if (finalFocusNode !== undefined && finalFocusPath !== undefined) {
        env.setFocusedPathKey(finalFocusPath);
        env.directFocus(finalFocusNode, 0, undefined, finalFocusPath);
      }
    });
  return visualLineCount === undefined ? { applied: true } : { applied: true, visualLineCount };
}

export function runPaneJoinRows(
  env: PaneVimAdapterEnv,
  focusedKey: string | undefined,
  count: number,
): VimExecutionOutcome {
  const track = resolvePaneTrack(env.getModel(), focusedKey);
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
  if (hasSelection(env.getSelection())) {
    env.setSelection(clearSelection(env.getSelection()));
  }
  void env.replica
    .dispatch({
      kind: "vimJoinRows",
      primary: { parent: primary.line.parent, node: primary.line.node },
      primaryExpanded: primary.expanded,
      mergeNext: rows.slice(1).map((nextRow) => nextRow.line.node),
    })
    .then((joinCaret) => {
      if (joinCaret === undefined) {
        return;
      }
      env.setFocusedPathKey(primary.pathKey);
      env.directFocus(primary.line.node, joinCaret, undefined, primary.pathKey);
    });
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

/** Runs Vim Normal `Enter` (`activate`) on a focused non-text aux control. */
export function runPaneActivate(env: PaneVimAdapterEnv, focusedSiteKey: string | undefined): boolean {
  if (focusedSiteKey === undefined) {
    return false;
  }
  return env.getModel().auxByKey.has(focusedSiteKey) ? (env.activateSite?.(focusedSiteKey) ?? false) : false;
}

export function runPaneHistorySteps(
  env: PaneVimAdapterEnv,
  liveCaretKey: string | undefined,
  kind: "undo" | "redo",
  count: number,
): boolean {
  const canRun = kind === "undo" ? env.replica.canUndo() : env.replica.canRedo();
  if (!canRun && !env.replica.hasPendingWrites()) {
    return false;
  }
  const beforeModel = env.getModel();
  const anchor = capturePaneFocusAnchor(beforeModel, liveCaretKey);
  const steps = Math.max(1, count);
  const promises: Promise<boolean>[] = [];
  for (let i = 0; i < steps; i++) {
    promises.push((kind === "undo" ? env.replica.undo() : env.replica.redo()).catch(() => false));
  }
  void Promise.all(promises).then((results) => {
    if (!results.some(Boolean) || anchor === undefined) {
      return;
    }
    const recover = () => {
      const afterModel = env.getModel();
      if (!afterModel.byPathKey.has(anchor.key)) {
        const recovered = resolvePaneFocusRecovery(afterModel, anchor);
        if (recovered !== undefined) {
          env.setFocusedPathKey(recovered);
          env.focusPath(recovered, 0);
        }
      }
    };
    // Defer recovery past the React commit triggered by editorUpdate when running in a browser DOM.
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(recover);
    } else {
      recover();
    }
  });
  return true;
}
