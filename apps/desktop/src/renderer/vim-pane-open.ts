// Purpose: Resolves and executes Vim `o`/`O` row creation across normal outlines, top-level searches, Supertag tables, and inline expanded searches.

import type { NodeAddress, NodeId } from "@lode/core/client";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { draftFocusKey } from "./focus-controller.ts";
import { clearSelection } from "./outline-selection.ts";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import type { PaneVimAdapterEnv } from "./vim-pane-ops.ts";
import { lastGraphemeStartBefore, type VimOuterExecutionOutcome } from "./vim-surface.ts";
import { extendPath, pathKeyOf } from "./workspace-helpers.ts";

export type OpenRowTarget =
  | Readonly<{
      kind: "normal";
      parent: NodeAddress;
      parentPath: readonly string[];
      anchorNode?: NodeAddress;
      openAsFirstChild: boolean;
      fallbackIndex: number;
      basePos: number;
      anchorRowKey?: string;
      anchorSide?: "before" | "after";
    }>
  | Readonly<{
      kind: "search";
      parent: NodeAddress;
      parentPath: readonly string[];
      tag?: NodeId;
      searchParentPathKey: string;
    }>;

/** Resolves parent, path, position, and search creation metadata for `o`/`O` across normal, top-level search, Supertag table, and inline expanded search views. */
export function resolveOpenRowTarget(
  replica: Pick<EditorWorkspace, "system">,
  model: PaneNavigationModel,
  focusedKey: string | undefined,
  placement: "open-below" | "open-above",
): OpenRowTarget | undefined {
  const entry = focusedKey === undefined ? undefined : model.byPathKey.get(focusedKey);
  if (entry === undefined) {
    return undefined;
  }
  const { row } = entry;
  const openAsFirstChild = placement === "open-below" && row.expanded && row.hasVisibleChildren;
  if (!openAsFirstChild && row.searchList !== undefined) {
    return {
      kind: "search",
      parent: replica.system.home,
      parentPath: row.path.slice(0, -1),
      tag: row.searchList.primarySupertag,
      searchParentPathKey: row.searchList.parentPathKey,
    };
  }
  const parent = openAsFirstChild ? row.line.node : row.line.parent;
  const parentPath = openAsFirstChild ? row.path : row.path.slice(0, -1);
  const anchorIndex = row.rowState.unfilteredIndex >= 0 ? row.rowState.unfilteredIndex : row.siblingIndex;
  const basePos = openAsFirstChild ? 0 : placement === "open-above" ? anchorIndex : anchorIndex + 1;
  return {
    kind: "normal",
    parent,
    parentPath,
    anchorNode: openAsFirstChild ? undefined : row.line.node,
    openAsFirstChild,
    fallbackIndex: row.siblingIndex,
    basePos,
    anchorRowKey: openAsFirstChild ? row.children[0]?.pathKey : focusedKey,
    anchorSide: openAsFirstChild || placement === "open-above" ? "before" : "after",
  };
}

export function runPaneOpenRow(
  env: PaneVimAdapterEnv,
  focusedKey: string | undefined,
  placement: "open-below" | "open-above",
  count: number,
  replayText?: string,
): VimOuterExecutionOutcome {
  const model = env.getModel();
  const openDraft = (parentPathKey: string): VimOuterExecutionOutcome => {
    const draftKey = draftFocusKey(parentPathKey);
    if (!model.auxByKey.has(draftKey) || env.activateDraft === undefined) {
      return { applied: false };
    }
    env.setSelection(clearSelection(env.getSelection()));
    env.setFocusedPathKey(draftKey);
    env.activateDraft(parentPathKey);
    return { applied: true, targetEditorId: draftKey, isDraft: true };
  };
  const aux = focusedKey === undefined ? undefined : model.auxByKey.get(focusedKey);
  if (aux?.kind === "draft" && replayText === undefined) {
    return openDraft(aux.anchorPathKey);
  }
  const target = resolveOpenRowTarget(env.replica, model, focusedKey, placement);
  if (target === undefined) {
    return { applied: false };
  }
  if (target.kind === "search") {
    if (target.tag === undefined) {
      return { applied: false };
    }
    if (replayText === undefined) {
      return openDraft(target.searchParentPathKey);
    }
    if (replayText.length === 0) {
      return { applied: false };
    }
  }
  const text = replayText ?? "";
  const pendingEditorId = Symbol("vim-open-row");
  const caret = replayText !== undefined && text.length > 0 ? lastGraphemeStartBefore(text, text.length) : 0;
  env.setSelection(clearSelection(env.getSelection()));
  void env.replica
    .dispatch({
      kind: "vimOpenRows",
      parent: target.parent,
      anchorNode: target.kind === "normal" ? target.anchorNode : undefined,
      placement,
      openAsFirstChild: target.kind === "normal" ? target.openAsFirstChild : false,
      fallbackIndex: target.kind === "normal" ? target.fallbackIndex : 0,
      count: Math.max(1, count),
      text,
      tag: target.kind === "search" ? target.tag : undefined,
    })
    .then((created) => {
      if (created === undefined) {
        return;
      }
      const targetPath = pathKeyOf(extendPath(target.parentPath, created.key));
      if (target.kind === "normal" && replayText === undefined) {
        env.pinEditRow?.({
          parentPathKey: pathKeyOf(target.parentPath),
          owner: target.parent,
          node: created.node,
          nodeKey: created.key,
          rowPathKey: targetPath,
          recoveryKey: focusedKey,
          anchorRowKey: target.anchorRowKey,
          anchorSide: target.anchorSide,
        });
      }
      env.rebindInsertTarget?.(pendingEditorId, targetPath);
      env.setFocusedPathKey(targetPath);
      env.directFocus(created.node, caret, undefined, targetPath);
    });
  return { applied: true, targetEditorId: pendingEditorId };
}
