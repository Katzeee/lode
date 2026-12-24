// Purpose: Resolves and executes Vim `o`/`O` row creation across normal outlines, top-level searches, Supertag tables, and inline expanded searches.

import { addTag, create, createWithText, sameAddress, type NodeAddress, type NodeId, type Workspace } from "@lode/core";
import { draftFocusKey } from "./focus-controller.ts";
import { clearSelection } from "./outline-selection.ts";
import type { PaneNavigationModel } from "./pane-navigation.ts";
import type { PaneVimAdapterEnv } from "./vim-pane-ops.ts";
import { lastGraphemeStartBefore, type VimOuterExecutionOutcome } from "./vim-surface.ts";
import { extendPath, pathKeyOf, stableAddressKey } from "./workspace-helpers.ts";

export type OpenRowTarget =
  | Readonly<{
      kind: "normal";
      parent: NodeAddress;
      parentPath: readonly string[];
      basePos?: number;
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
  replica: Workspace,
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
  // Resolve insertion position in the parent's unfiltered child list so filtered views preserve real CRDT sibling order.
  let basePos = 0;
  if (!openAsFirstChild) {
    const realIndex = replica.readOutline(parent).rows.findIndex((r) => sameAddress(r.node, row.line.node));
    const anchorIndex = realIndex >= 0 ? realIndex : row.siblingIndex;
    basePos = placement === "open-above" ? anchorIndex : anchorIndex + 1;
  }
  return {
    kind: "normal",
    parent,
    parentPath,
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
  const createdNodes = env.replica.execute((scope) => {
    const inserted: NodeAddress[] = [];
    for (let i = 0; i < Math.max(1, count); i++) {
      const pos = target.kind === "normal" && target.basePos !== undefined ? target.basePos + i : undefined;
      const created =
        text.length > 0
          ? createWithText(scope, target.parent, [{ insert: text }], pos)
          : create(scope, target.parent, pos);
      if (created !== undefined) {
        if (target.kind === "search" && target.tag !== undefined) {
          addTag(scope, [created], target.tag);
        }
        inserted.push(created);
      }
    }
    return inserted;
  });
  const targetNode = createdNodes.at(-1);
  if (targetNode === undefined) {
    return { applied: false };
  }
  const targetNodeKey = stableAddressKey(env.replica, targetNode);
  const targetPath = pathKeyOf(extendPath(target.parentPath, targetNodeKey));
  if (target.kind === "normal" && replayText === undefined) {
    env.pinEditRow?.({
      parentPathKey: pathKeyOf(target.parentPath),
      owner: target.parent,
      node: targetNode,
      nodeKey: targetNodeKey,
      rowPathKey: targetPath,
      recoveryKey: focusedKey,
      anchorRowKey: target.anchorRowKey,
      anchorSide: target.anchorSide,
    });
  }
  env.setSelection(clearSelection(env.getSelection()));
  env.setFocusedPathKey(targetPath);
  const caret = replayText !== undefined && text.length > 0 ? lastGraphemeStartBefore(text, text.length) : 0;
  env.directFocus(targetNode, caret, undefined, targetPath);
  return { applied: true, targetEditorId: targetPath };
}
