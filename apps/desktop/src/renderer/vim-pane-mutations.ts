// Purpose: Executes atomic, single-step CRDT Vim item mutations (delete, change, yank, open row, join, paste) for any Pane surface.

import {
  create,
  createWithText,
  deleteOccurrences,
  editLineText,
  pasteOutlineRows,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import { DEFAULT_VIM_REGISTER, type VimController, type VimExecutionOutcome } from "@cairn/input/vim";
import { clearSelection, hasSelection } from "./outline-selection.ts";
import type { PaneVimAdapterEnv } from "./vim-pane-ops.ts";
import { runPaneShift } from "./vim-pane-shift.ts";
import {
  resolvePostDeleteTarget,
  resolveRowsForItemOperator,
  resolveRowsForVisualAction,
  topLevelRowsOf,
  toRegisterPayload,
} from "./vim-pane-track.ts";
import {
  lastGraphemeStartBefore,
  type VimItemRegisterPayload,
  type VimOuterExecutionOutcome,
  type VimOuterItemAction,
  type VimOuterPasteAction,
} from "./vim-surface.ts";
import { extendPath, pathKeyOf, runsTextLength, stableAddressKey } from "./workspace-helpers.ts";

function createTextLineInScope(
  scope: Parameters<Parameters<Workspace["execute"]>[0]>[0],
  parent: NodeAddress,
  text: string,
  position?: number,
): NodeAddress | undefined {
  return text.length > 0
    ? createWithText(scope, parent, [{ insert: text }], position)
    : create(scope, parent, position);
}

export function runPaneItemOperator(
  env: PaneVimAdapterEnv,
  focusedKey: string | undefined,
  readOnly: boolean,
  action: VimOuterItemAction,
  controller: VimController<VimItemRegisterPayload>,
  fromVisualLine: boolean,
  ownsVisualSelection: boolean,
): VimOuterExecutionOutcome {
  const model = env.getModel();
  const resolved =
    action.type === "item-operator"
      ? { rows: resolveRowsForItemOperator(env.replica, model, focusedKey, action), visualLineCount: undefined }
      : resolveRowsForVisualAction(
          env.replica,
          model,
          env.getSelection(),
          focusedKey,
          action.lineCount,
          fromVisualLine,
          ownsVisualSelection,
        );
  if (resolved.rows.length === 0) {
    return { applied: false };
  }
  const topLevel = topLevelRowsOf(resolved.rows);
  const { visualLineCount } = resolved;
  const finish = (): VimExecutionOutcome =>
    visualLineCount === undefined ? { applied: true } : { applied: true, visualLineCount };

  if (action.operator === "yank") {
    controller.writeRegister(
      action.register,
      { kind: "items", payload: toRegisterPayload(env.replica, topLevel) },
      "yank",
    );
    if (hasSelection(env.getSelection())) {
      env.setSelection(clearSelection(env.getSelection()));
    }
    return finish();
  }
  if (readOnly) {
    return { applied: false };
  }
  if (action.operator === "delete") {
    const deletable = topLevel.filter((row) => row.line.canDelete);
    if (deletable.length === 0) {
      return { applied: false };
    }
    const payload = toRegisterPayload(env.replica, deletable);
    const landing = resolvePostDeleteTarget(env.replica, model, deletable);
    if (
      !env.replica.execute(
        deleteOccurrences,
        deletable.map((row) => row.line),
      )
    ) {
      return { applied: false };
    }
    controller.writeRegister(action.register, { kind: "items", payload }, "delete");
    env.setSelection(clearSelection(env.getSelection()));
    if (landing !== undefined) {
      env.setFocusedPathKey(landing.pathKey);
      env.directFocus(landing.line.node, 0, undefined, landing.pathKey);
    }
    return finish();
  }
  if (action.operator === "change") {
    const primary = topLevel[0]!;
    if (!primary.line.canEditName) {
      return { applied: false };
    }
    const extras = topLevel.slice(1).filter((row) => row.line.canDelete);
    const payload = toRegisterPayload(env.replica, topLevel);
    const currentLen = runsTextLength(primary.line.name);
    const replacement = action.replayText ?? "";
    const changed = env.replica.execute((scope) => {
      let mutated =
        extras.length > 0 &&
        deleteOccurrences(
          scope,
          extras.map((row) => row.line),
        );
      const delta: ({ delete: number } | { insert: string })[] = [];
      if (currentLen > 0) {
        delta.push({ delete: currentLen });
      }
      if (replacement.length > 0) {
        delta.push({ insert: replacement });
      }
      if (delta.length > 0) {
        mutated = editLineText(scope, primary.line, delta) !== undefined || mutated;
      }
      return mutated || currentLen === 0;
    });
    if (!changed) {
      return { applied: false };
    }
    controller.writeRegister(action.register, { kind: "items", payload }, "change");
    env.setSelection(clearSelection(env.getSelection()));
    const caret =
      action.replayText !== undefined && replacement.length > 0
        ? lastGraphemeStartBefore(replacement, replacement.length)
        : 0;
    env.setFocusedPathKey(primary.pathKey);
    env.directFocus(primary.line.node, caret, undefined, primary.pathKey);
    return { ...finish(), targetEditorId: primary.pathKey };
  }
  const repeats = action.type === "visual-operator" ? Math.max(1, action.count) : 1;
  return runPaneShift(env, model, topLevel, action.operator, repeats, visualLineCount);
}

export function runPaneOpenRow(
  env: PaneVimAdapterEnv,
  focusedKey: string | undefined,
  placement: "open-below" | "open-above",
  count: number,
  replayText?: string,
): VimOuterExecutionOutcome {
  const model = env.getModel();
  const auxSite = focusedKey === undefined ? undefined : model.auxByKey.get(focusedKey);
  if (auxSite !== undefined && (auxSite.kind === "draft" || auxSite.kind === "placeholder")) {
    if (replayText !== undefined) {
      return { applied: false };
    }
    return env.activateSite?.(auxSite.siteKey) === true
      ? { applied: true, targetEditorId: auxSite.siteKey }
      : { applied: false };
  }
  const entry = focusedKey === undefined ? undefined : model.byPathKey.get(focusedKey);
  if (entry === undefined) {
    return { applied: false };
  }
  const { row } = entry;
  const openAsFirstChild = placement === "open-below" && row.expanded && row.hasVisibleChildren;
  const parent = openAsFirstChild ? row.line.node : row.line.parent;
  const parentPath = openAsFirstChild ? row.path : row.path.slice(0, -1);
  const basePosition = openAsFirstChild ? 0 : placement === "open-above" ? row.siblingIndex : row.siblingIndex + 1;
  const text = replayText ?? "";
  const createdNodes = env.replica.execute((scope) => {
    const inserted: NodeAddress[] = [];
    for (let i = 0; i < Math.max(1, count); i++) {
      const created = createTextLineInScope(scope, parent, text, basePosition + i);
      if (created !== undefined) {
        inserted.push(created);
      }
    }
    return inserted;
  });
  if (createdNodes.length === 0) {
    return { applied: false };
  }
  const targetNode = createdNodes.at(-1)!;
  const targetPath = pathKeyOf(extendPath(parentPath, stableAddressKey(env.replica, targetNode)));
  env.setSelection(clearSelection(env.getSelection()));
  env.setFocusedPathKey(targetPath);
  const caret = replayText !== undefined && text.length > 0 ? lastGraphemeStartBefore(text, text.length) : 0;
  env.directFocus(targetNode, caret, undefined, targetPath);
  return { applied: true, targetEditorId: targetPath };
}

export function runPanePasteItems(
  env: PaneVimAdapterEnv,
  focusedKey: string | undefined,
  action: VimOuterPasteAction,
  controller: VimController<VimItemRegisterPayload>,
  fromVisualLine: boolean,
  ownsVisualSelection: boolean,
): VimExecutionOutcome {
  const regEntry = controller.readRegister(action.register);
  if (regEntry === undefined) {
    return { applied: false };
  }
  const model = env.getModel();
  const isVisual = action.type === "visual-paste";
  const resolvedVisual = isVisual
    ? resolveRowsForVisualAction(
        env.replica,
        model,
        env.getSelection(),
        focusedKey,
        action.lineCount,
        fromVisualLine,
        ownsVisualSelection,
      )
    : undefined;
  const replacedTopLevel = isVisual ? topLevelRowsOf(resolvedVisual!.rows).filter((r) => r.line.canDelete) : [];
  if (isVisual && replacedTopLevel.length === 0) {
    return { applied: false };
  }
  const anchorRow = isVisual
    ? replacedTopLevel[0]
    : focusedKey === undefined
      ? undefined
      : model.byPathKey.get(focusedKey)?.row;
  if (anchorRow === undefined) {
    return { applied: false };
  }
  const replacedPayload = isVisual ? toRegisterPayload(env.replica, replacedTopLevel) : undefined;
  const parent = anchorRow.line.parent;
  const parentPath = anchorRow.path.slice(0, -1);
  const basePosition = isVisual
    ? anchorRow.siblingIndex
    : action.placement === "before"
      ? anchorRow.siblingIndex
      : anchorRow.siblingIndex + 1;
  const insertedNodes = env.replica.execute((scope) => {
    if (replacedTopLevel.length > 0) {
      deleteOccurrences(
        scope,
        replacedTopLevel.map((row) => row.line),
      );
    }
    const inserted: NodeAddress[] = [];
    let cursorPos = basePosition;
    for (let c = 0; c < Math.max(1, action.count); c++) {
      if (regEntry.kind === "items") {
        for (const item of regEntry.payload) {
          const pasted = pasteOutlineRows(
            scope,
            { workspace: item.workspaceId, nodes: [item.node] },
            { kind: "insert", parent, position: cursorPos },
            { atCaret: false },
          );
          if (pasted.length > 0) {
            for (const occ of pasted) {
              inserted.push(occ.node);
              cursorPos++;
            }
          } else {
            const cloned = createTextLineInScope(scope, parent, item.text, cursorPos);
            if (cloned !== undefined) {
              inserted.push(cloned);
              cursorPos++;
            }
          }
        }
      } else {
        const created = createTextLineInScope(scope, parent, regEntry.text, cursorPos);
        if (created !== undefined) {
          inserted.push(created);
          cursorPos++;
        }
      }
    }
    return inserted;
  });
  if (insertedNodes.length === 0) {
    return { applied: false };
  }
  if (isVisual && !action.preserveRegister && replacedPayload !== undefined) {
    controller.writeRegister(DEFAULT_VIM_REGISTER, { kind: "items", payload: replacedPayload }, "delete");
  }
  env.setSelection(clearSelection(env.getSelection()));
  const firstNode = insertedNodes[0]!;
  const firstPath = pathKeyOf(extendPath(parentPath, stableAddressKey(env.replica, firstNode)));
  env.setFocusedPathKey(firstPath);
  env.directFocus(firstNode, 0, undefined, firstPath);
  return isVisual ? { applied: true, visualLineCount: resolvedVisual!.visualLineCount } : { applied: true };
}
