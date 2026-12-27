// Purpose: Executes Pane-scoped interactive vertical, horizontal, and Tab/Shift+Tab navigation against PaneNavigationModel while maintaining sticky lane and goal-column state.

import type { NodeAddress } from "@lode/core/client";
import { writeCopiedRows } from "./clipboard.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { LineRange } from "./line-editor.tsx";
import { hasSelection, pruneSelection, resolveTopLevelRows, type OutlineSelection } from "./outline-selection.ts";
import {
  buildPaneNavigationModel,
  laneOfPaneSite,
  resolvePaneLinearNeighbor,
  resolvePaneTabTarget,
  resolvePaneVerticalTarget,
  type PaneAuxSite,
  type PaneAuxSiteKind,
  type PaneNavigationModel,
  type PaneNavLane,
} from "./pane-navigation.ts";
import { compareDomOrder } from "./pane-focus-scope.ts";
import type { PaneSelectionOptions, RegisteredPaneView } from "./pane-rows-target.ts";
import { selectAllInPane, stepPaneSelection } from "./pane-selection-range.ts";
import { lastGraphemeStartBefore } from "./vim-surface.ts";
import { extendPath, pathKeyOf, plainText, type TreeRow } from "./workspace-helpers.ts";

export function buildPaneNavRuntime(
  args: Readonly<{
    options: PaneSelectionOptions;
    model: PaneNavigationModel;
    selection: OutlineSelection;
    getNavLane: () => PaneNavLane | undefined;
    setNavLane: (lane: PaneNavLane | undefined) => void;
    getSideRow?: () => string | undefined;
    setFocusedPathKey: (pathKey: string) => void;
    clearSelection: () => void;
  }>,
): PaneNavigationRuntime {
  const { options } = args;
  return {
    replica: options.replica,
    closing: options.closing,
    isTrashRoot: options.isTrashRoot,
    isVimNormal: options.host.vimHost.enabled && options.host.vimHost.getMode() !== "insert",
    model: args.model,
    selection: args.selection,
    getNavLane: args.getNavLane,
    setNavLane: args.setNavLane,
    getSideRow: args.getSideRow,
    setFocusedPathKey: args.setFocusedPathKey,
    clearSelection: args.clearSelection,
    captureVerticalGoal: options.captureVerticalGoal,
    resetGoal: options.resetGoal,
    directFocus: options.directFocus,
    focusPath: options.focusPath,
    moveFocusVerticalPath: options.moveFocusVerticalPath,
  };
}

export function stepPaneSelectionWithCaret(
  model: PaneNavigationModel,
  currentSelection: OutlineSelection,
  fallbackPathKey: string,
  direction: "up" | "down",
): Readonly<{ next?: OutlineSelection; focusKey?: string }> {
  const before = pruneSelection(
    currentSelection,
    model.all.map((entry) => entry.row),
  );
  const next = stepPaneSelection(before, model, fallbackPathKey, direction);
  window.getSelection()?.removeAllRanges();
  if (next === before) {
    return {};
  }
  return {
    next,
    focusKey: next.selection.kind === "items" ? next.selection.focusKey : undefined,
  };
}

export function selectAllRowsInPane(
  current: OutlineSelection,
  model: PaneNavigationModel,
  key: string | undefined,
): OutlineSelection {
  window.getSelection()?.removeAllRanges();
  return selectAllInPane(current, model, key);
}

export type PaneSiteHandlers = Readonly<{
  getKind: () => PaneAuxSiteKind;
  isClosing: () => boolean;
  canEnterInsert: () => boolean;
  canRemove: () => boolean;
  activate: () => boolean;
  enterInsert: () => boolean;
  remove: () => boolean;
}>;

export class PaneSiteRegistry {
  readonly views = new Map<string, RegisteredPaneView>();
  readonly auxSites = new Map<string, PaneAuxSite>();
  readonly #handlers = new Map<string, PaneSiteHandlers>();
  #nextOrder = 0;

  readonly syncView = (view: Omit<RegisteredPaneView, "order">): void => {
    const existing = this.views.get(view.viewId);
    this.views.set(view.viewId, { ...view, order: existing?.order ?? ++this.#nextOrder });
  };

  readonly unregisterView = (viewId: string): void => {
    this.views.delete(viewId);
  };

  readonly syncAuxSite = (site: Omit<PaneAuxSite, "order"> & { order?: number }): void => {
    const existing = this.auxSites.get(site.siteKey);
    this.auxSites.set(site.siteKey, { ...site, order: site.order ?? existing?.order ?? ++this.#nextOrder });
  };

  readonly unregisterAuxSite = (siteKey: string): void => {
    this.auxSites.delete(siteKey);
    this.#handlers.delete(siteKey);
  };

  readonly registerSiteHandlers = (siteKey: string, handlers: PaneSiteHandlers): (() => void) => {
    this.#handlers.set(siteKey, handlers);
    return () => {
      if (this.#handlers.get(siteKey) === handlers) {
        this.#handlers.delete(siteKey);
      }
    };
  };

  readonly getSiteHandlers = (siteKey: string): PaneSiteHandlers | undefined => this.#handlers.get(siteKey);

  readonly activateSite = (siteKey: string): boolean => this.#handlers.get(siteKey)?.activate() ?? false;

  readonly getModel = (): PaneNavigationModel => buildOrderedPaneModel(this.views, this.auxSites);

  readonly getSpineKeys = (): ReadonlySet<string> => new Set(this.getModel().spine.map((entry) => entry.pathKey));
}

export function buildOrderedPaneModel(
  views: ReadonlyMap<string, RegisteredPaneView>,
  auxSites: ReadonlyMap<string, PaneAuxSite>,
): PaneNavigationModel {
  const entries = [...views.values()];
  entries.sort((a, b) => compareDomOrder(a.getElement(), b.getElement()) || a.order - b.order);
  return buildPaneNavigationModel(
    entries.map((entry, index) => ({ ...entry, order: index })),
    [...auxSites.values()],
  );
}

export function copySelectedPaneRows(
  replica: EditorWorkspace,
  model: PaneNavigationModel,
  selection: OutlineSelection,
  event: ClipboardEvent,
  focused?: TreeRow,
): boolean {
  const allRows = model.all.map((entry) => entry.row);
  return writeCopiedRows(event, replica, resolveTopLevelRows(pruneSelection(selection, allRows), allRows), focused);
}

export type PaneNavigationRuntime = Readonly<{
  replica: EditorWorkspace;
  closing: boolean;
  isTrashRoot: boolean;
  isVimNormal: boolean;
  model: PaneNavigationModel;
  selection: OutlineSelection;
  getNavLane: () => PaneNavLane | undefined;
  setNavLane: (lane: PaneNavLane | undefined) => void;
  getSideRow?: () => string | undefined;
  setFocusedPathKey: (pathKey: string) => void;
  clearSelection: () => void;
  captureVerticalGoal: (range: LineRange) => void;
  resetGoal: () => void;
  directFocus: (node: NodeAddress, offset: number, end?: number, pathKey?: string) => void;
  focusPath: (
    pathKey: string,
    offset: number,
    end?: number,
    options?: Readonly<{ clampNormal?: boolean; preserveGoal?: boolean }>,
  ) => void;
  moveFocusVerticalPath: (
    pathKey: string,
    direction: "up" | "down",
    range: LineRange,
    fallbackPathKey?: string,
    options?: Readonly<{ clampNormal?: boolean; ignoreTargetX?: boolean; verticalMode?: "logical" | "display" }>,
  ) => boolean;
}>;

export function runPaneVerticalNavigation(
  rt: PaneNavigationRuntime,
  fromPathKey: string,
  direction: "up" | "down",
  range: LineRange,
): boolean {
  if (!rt.model.auxByKey.has(fromPathKey)) {
    rt.captureVerticalGoal(range);
  }
  const lane = rt.getNavLane() ?? laneOfPaneSite(rt.model, fromPathKey) ?? { kind: "spine" };
  rt.setNavLane(lane);
  const target = resolvePaneVerticalTarget(rt.model, fromPathKey, direction, {
    lane,
    exitTable: true,
    includeAuxSpine: true,
  });
  if (target === undefined) {
    return false;
  }
  if (target.isControl === true) {
    rt.setFocusedPathKey(target.pathKey);
    rt.focusPath(target.pathKey, 0, undefined, { preserveGoal: true });
    return true;
  }
  const moved = rt.moveFocusVerticalPath(target.pathKey, direction, range, target.fallbackPathKey, {
    clampNormal: rt.isVimNormal,
    ignoreTargetX: target.crossedLane === true,
    verticalMode: rt.isVimNormal ? "logical" : "display",
  });
  if (moved) {
    rt.setFocusedPathKey(target.pathKey);
  }
  return moved;
}

export function runPaneHorizontalNavigation(
  rt: PaneNavigationRuntime,
  fromPathKey: string,
  direction: "left" | "right",
): boolean {
  const target = resolvePaneLinearNeighbor(
    rt.model,
    fromPathKey,
    direction === "left" ? "prev" : "next",
    rt.getSideRow?.(),
  );
  if (target === undefined) {
    return false;
  }
  if (hasSelection(rt.selection)) {
    rt.clearSelection();
  }
  rt.resetGoal();
  rt.setNavLane(laneOfPaneSite(rt.model, target.siteKey));
  let offset = 0;
  if (direction === "left" && target.kind === "row") {
    const text = plainText(target.entry.row.line.name);
    offset = rt.isVimNormal ? (text.length === 0 ? 0 : lastGraphemeStartBefore(text, text.length)) : text.length;
  }
  rt.setFocusedPathKey(target.siteKey);
  rt.focusPath(target.siteKey, offset, undefined, rt.isVimNormal ? { clampNormal: true } : undefined);
  return true;
}

export function runPaneTabNavigation(
  rt: PaneNavigationRuntime,
  fromPathKey: string,
  direction: "next" | "prev",
): boolean {
  const resolution = resolvePaneTabTarget(rt.model, fromPathKey, direction, rt.getSideRow?.());
  if (resolution === undefined) {
    return false;
  }
  if (resolution.kind === "consume") {
    return true;
  }
  if (hasSelection(rt.selection)) {
    rt.clearSelection();
  }
  rt.resetGoal();
  if (resolution.kind === "site") {
    rt.setNavLane(laneOfPaneSite(rt.model, resolution.site.siteKey));
    rt.setFocusedPathKey(resolution.site.siteKey);
    rt.focusPath(resolution.site.siteKey, 0, undefined, rt.isVimNormal ? { clampNormal: true } : undefined);
    return true;
  }
  if (rt.closing || rt.isTrashRoot) {
    return true;
  }
  const { hostRow } = resolution;
  const existingKey = hostRow.rowState.horizontalValueKeys?.[0];
  if (existingKey !== undefined) {
    const valuePath = pathKeyOf(extendPath(hostRow.path, existingKey));
    rt.setNavLane({ kind: "field-value" });
    rt.setFocusedPathKey(valuePath);
    rt.focusPath(valuePath, 0);
    return true;
  }
  void rt.replica.dispatch({ kind: "create", parent: hostRow.line.node }).then((created) => {
    if (created !== undefined) {
      const valuePath = pathKeyOf(extendPath(hostRow.path, created.key));
      rt.setNavLane({ kind: "field-value" });
      rt.setFocusedPathKey(valuePath);
      rt.directFocus(created.node, 0, undefined, valuePath);
    }
  });
  return true;
}
