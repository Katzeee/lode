// Purpose: Resolves active view targets, personal-view accounts, and column option lists for view commands.

import { sameAddress, storedNode, type NodeId } from "@lode/core/client";
import { viewAccountFromFlag } from "../node-view-helpers.ts";
import { defaultViewToolbarVisible, viewToolbarKey } from "../view-toolbar-controller.ts";
import { singleOutlineRow, type CommandContext, type CommandViewContext } from "./types.ts";

/**
 * Resolves the active view context strictly from the command's target:
 * - explicit `ctx.view` (page header / homepage tab / global page trigger), OR
 * - a single focused/selected eligible outline row (scoped by `row.pathKey`, auto-expanding on toolbar/panel actions).
 * Multi-selected outline rows, tuple rows, Trash rows, and table rows do not inherit the outer page's view.
 */
export function resolveTargetView(ctx: CommandContext): CommandViewContext | undefined {
  if (ctx.view !== undefined) {
    return ctx.view;
  }
  if (ctx.target.nodes?.editable !== true) {
    return undefined;
  }
  const row = singleOutlineRow(ctx);
  if (
    row === undefined ||
    row.line.kind === "tuple" ||
    sameAddress(row.line.node, ctx.replica.system.schema) ||
    sameAddress(row.line.node, ctx.replica.system.trash)
  ) {
    return undefined;
  }
  const viewItems = row.viewItems ?? ctx.meta?.viewItems;
  const view = viewItems?.view ??
    row.nodeView ?? {
      node: storedNode(row.line.node),
      config: { viewType: "outline" as const, sort: [], filters: [] },
      source: "implicit" as const,
      hasPersonalOverride: false,
      hasSharedDefault: false,
    };
  const { expandable } = ctx.target;
  return {
    address: row.line.node,
    viewKey: row.pathKey,
    view,
    candidateFields: ctx.meta?.viewCandidateFields ?? [],
    usesPersonalViews: ctx.meta?.usesPersonalViews,
    onExpandHost: expandable === undefined ? undefined : () => expandable.setExpanded(true),
  };
}

export function viewAccountForCtx(ctx: CommandContext, viewCtx: CommandViewContext): string | undefined {
  return viewAccountFromFlag(viewCtx.usesPersonalViews ?? ctx.meta?.usesPersonalViews);
}

export function activeViewInfo(ctx: CommandContext) {
  const viewCtx = resolveTargetView(ctx);
  if (viewCtx === undefined) {
    return undefined;
  }
  const key = viewToolbarKey(ctx.replica, viewCtx.viewKey);
  const defaultVisible = defaultViewToolbarVisible(ctx.replica, viewCtx.address, viewCtx.view);
  const visible = ctx.toolbar.isVisible(key, defaultVisible);
  return { viewCtx, key, visible };
}

export function allColumnOptions(viewCtx: CommandViewContext): readonly NodeId[] {
  const columns = viewCtx.view.config.columns ?? [];
  const columnSet = new Set(columns);
  return [...columns, ...viewCtx.candidateFields.filter((field) => !columnSet.has(field))];
}
