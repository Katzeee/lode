// Purpose: Executes atomic, single-step daemon Vim item mutations (delete, change, yank, paste) for any Pane surface.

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
import { extendPath, pathKeyOf, runsTextLength } from "./workspace-helpers.ts";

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
      ? { rows: resolveRowsForItemOperator(model, focusedKey, action), visualLineCount: undefined }
      : resolveRowsForVisualAction(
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
      { kind: "items", payload: toRegisterPayload(env.replica.id, topLevel) },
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
    const payload = toRegisterPayload(env.replica.id, deletable);
    const landing = resolvePostDeleteTarget(model, deletable);
    controller.writeRegister(action.register, { kind: "items", payload }, "delete");
    env.setSelection(clearSelection(env.getSelection()));
    void env.replica
      .dispatch({
        kind: "deleteOccurrences",
        lines: deletable.map((row) => ({ parent: row.line.parent, node: row.line.node })),
      })
      .then((deleted) => {
        if (deleted && landing !== undefined) {
          env.setFocusedPathKey(landing.pathKey);
          env.directFocus(landing.line.node, 0, undefined, landing.pathKey);
        }
      });
    return finish();
  }
  if (action.operator === "change") {
    const primary = topLevel[0]!;
    if (!primary.line.canEditName) {
      return { applied: false };
    }
    const extras = topLevel.slice(1).filter((row) => row.line.canDelete);
    const payload = toRegisterPayload(env.replica.id, topLevel);
    const currentLen = runsTextLength(primary.line.name);
    const replacement = action.replayText ?? "";
    controller.writeRegister(action.register, { kind: "items", payload }, "change");
    env.setSelection(clearSelection(env.getSelection()));
    const caret =
      action.replayText !== undefined && replacement.length > 0
        ? lastGraphemeStartBefore(replacement, replacement.length)
        : 0;
    env.setFocusedPathKey(primary.pathKey);
    env.directFocus(primary.line.node, caret, undefined, primary.pathKey);
    void env.replica.dispatch({
      kind: "vimChangeRows",
      primary: { parent: primary.line.parent, node: primary.line.node },
      deleteRest: extras.map((row) => ({ parent: row.line.parent, node: row.line.node })),
      clearLen: currentLen,
      ...(replacement.length > 0 ? { replacement } : {}),
    });
    return { ...finish(), targetEditorId: primary.pathKey };
  }
  const repeats = action.type === "visual-operator" ? Math.max(1, action.count) : 1;
  return runPaneShift(env, model, topLevel, action.operator, repeats, visualLineCount);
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
  const replacedPayload = isVisual ? toRegisterPayload(env.replica.id, replacedTopLevel) : undefined;
  const parent = anchorRow.line.parent;
  const parentPath = anchorRow.path.slice(0, -1);
  const basePos = isVisual
    ? anchorRow.siblingIndex
    : action.placement === "before"
      ? anchorRow.siblingIndex
      : anchorRow.siblingIndex + 1;
  if (isVisual && !action.preserveRegister && replacedPayload !== undefined) {
    controller.writeRegister(DEFAULT_VIM_REGISTER, { kind: "items", payload: replacedPayload }, "delete");
  }
  env.setSelection(clearSelection(env.getSelection()));
  void env.replica
    .dispatch({
      kind: "vimPasteItems",
      ...(replacedTopLevel.length > 0
        ? { deleteLines: replacedTopLevel.map((row) => ({ parent: row.line.parent, node: row.line.node })) }
        : {}),
      parent,
      basePos,
      count: Math.max(1, action.count),
      payload:
        regEntry.kind === "items" ? { kind: "items", items: regEntry.payload } : { kind: "text", text: regEntry.text },
    })
    .then((first) => {
      if (first === undefined) {
        return;
      }
      const firstPath = pathKeyOf(extendPath(parentPath, first.key));
      env.setFocusedPathKey(firstPath);
      env.directFocus(first.node, 0, undefined, firstPath);
    });
  return isVisual ? { applied: true, visualLineCount: resolvedVisual!.visualLineCount } : { applied: true };
}
