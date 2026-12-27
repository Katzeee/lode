// Purpose: Provides Pane FocusScope creation, Pane DOM focus restoration, and focus-boundary helpers for usePaneSelection.

import type { FocusScope } from "@cairn/input";
import type { CommandHostApi, SurfaceScopeData } from "./command-host-types.ts";
import type { CommandTarget, RegistryCommandId } from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { LineRange } from "./line-editor.tsx";
import { executeSelectedRowsAction } from "./outline-actions.ts";
import { hasSelection, shouldClearSelectionOnFocusTarget, type OutlineSelection } from "./outline-selection.ts";
import type { PaneSiteHandlers } from "./pane-navigation-actions.ts";
import type { PaneNavigationModel, PaneNavLane } from "./pane-navigation.ts";
import type { PaneSelectionOptions } from "./pane-rows-target.ts";
import { resolvePaneSiteTarget } from "./pane-site-target.ts";
import { createPaneVimSurface } from "./vim-pane-ops.ts";
import { capturePaneFocusAnchor, resolvePaneFocusRecovery, type PaneFocusAnchor } from "./vim-pane-track.ts";
import type { VimOuterSurface } from "./vim-surface.ts";

export function compareDomOrder(a: HTMLElement | null, b: HTMLElement | null): number {
  if (a === null || b === null || a === b) {
    return 0;
  }
  const pos = a.compareDocumentPosition(b);
  if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
    return -1;
  }
  return (pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0 ? 1 : 0;
}

export function shouldClearPaneSelectionOnFocus(
  selection: OutlineSelection,
  container: HTMLElement | null,
  target: EventTarget | null,
): boolean {
  if (!(target instanceof HTMLElement) || target === document.body || target === document.documentElement) {
    return false;
  }
  const inOverlay = target.closest('[role="dialog"], [role="menu"], [role="listbox"]') !== null;
  const textbox = target.closest<HTMLElement>('[role="textbox"]');
  const rowEl =
    textbox !== null && container !== null && container.contains(textbox)
      ? textbox.closest<HTMLElement>("[data-outline-row]")
      : null;
  const isOwnRowTextbox = rowEl !== null && container !== null && container.contains(rowEl);
  return shouldClearSelectionOnFocusTarget(selection, {
    inOverlay,
    isOwnRowTextbox,
    rowPathKey: isOwnRowTextbox ? rowEl.dataset.outlineRow : undefined,
  });
}

/** Resolves the innermost `[data-pane-site]` or `[data-outline-row]` site key owning current DOM focus inside a Pane container. */
export function resolveInnermostFocusedRowPathKey(container: HTMLElement | null): string | undefined {
  const active = typeof document === "undefined" ? null : document.activeElement;
  if (container === null || !(active instanceof HTMLElement) || !container.contains(active)) {
    return undefined;
  }
  const siteEl = active.closest<HTMLElement>("[data-pane-site]");
  if (siteEl !== null && container.contains(siteEl) && siteEl.dataset.paneSite !== undefined) {
    return siteEl.dataset.paneSite;
  }
  const rowEl = active.closest<HTMLElement>("[data-outline-row]");
  return rowEl !== null && container.contains(rowEl) ? rowEl.dataset.outlineRow : undefined;
}

const PANE_SITE_FOCUSABLE =
  '[role="textbox"], button:not(:disabled):not([tabindex="-1"]), [role="checkbox"]:not([aria-disabled="true"]):not([tabindex="-1"]), [tabindex="0"]';

/** Focuses the preferred site/row, first visible spine row, or first focusable control inside a Pane container. */
export function focusPaneContainer(
  container: HTMLElement | null,
  preferredPathKey: string | undefined,
  firstSpinePathKey: string | undefined,
  onActivated: () => void,
): boolean {
  if (container === null || container.closest("[inert]") !== null) {
    return false;
  }
  const focusAndConfirm = (el: HTMLElement | null): boolean => {
    if (el === null) {
      return false;
    }
    el.focus();
    const ok = document.activeElement === el || el.contains(document.activeElement);
    if (ok) {
      onActivated();
    }
    return ok;
  };
  const tryFocusByAttr = (
    selector: string,
    keyName: "paneSite" | "outlineRow",
    targetSelector: string,
    key?: string,
  ) => {
    if (key === undefined) {
      return false;
    }
    for (const el of container.querySelectorAll<HTMLElement>(selector)) {
      if (el.dataset[keyName] === key) {
        return focusAndConfirm(el.querySelector<HTMLElement>(targetSelector));
      }
    }
    return false;
  };
  return (
    tryFocusByAttr("[data-pane-site]", "paneSite", PANE_SITE_FOCUSABLE, preferredPathKey) ||
    tryFocusByAttr("[data-outline-row]", "outlineRow", '[role="textbox"]', preferredPathKey) ||
    tryFocusByAttr("[data-outline-row]", "outlineRow", '[role="textbox"]', firstSpinePathKey) ||
    focusAndConfirm(container.querySelector<HTMLElement>('[role="textbox"], button:not(:disabled)'))
  );
}

/** Reconciles the Pane's tracked focus anchor after rows update, recovering focus locally if the focused row unmounted. */
export function reconcilePaneFocusAfterCommit(
  args: Readonly<{
    replica: EditorWorkspace;
    model: PaneNavigationModel;
    container: HTMLElement | null;
    isPaneActive: boolean;
    focusedPathKeyRef: { current: string | undefined };
    lastFocusAnchorRef: { current: PaneFocusAnchor | undefined };
    resolvePinnedRecoveryKey?: (vanishedPathKey: string | undefined) => string | undefined;
    focusPath: (pathKey: string, offset: number, end?: number) => void;
  }>,
): void {
  const { model, container, isPaneActive, focusedPathKeyRef, lastFocusAnchorRef, resolvePinnedRecoveryKey, focusPath } =
    args;
  const liveDomKey = resolveInnermostFocusedRowPathKey(container);
  if (liveDomKey !== undefined && model.sitesByKey.has(liveDomKey)) {
    resolvePinnedRecoveryKey?.(undefined);
    focusedPathKeyRef.current = liveDomKey;
    if (model.byPathKey.has(liveDomKey)) {
      lastFocusAnchorRef.current = capturePaneFocusAnchor(model, liveDomKey);
    }
    return;
  }
  const trackedKey = focusedPathKeyRef.current;
  if (trackedKey !== undefined && model.sitesByKey.has(trackedKey)) {
    resolvePinnedRecoveryKey?.(undefined);
    if (model.byPathKey.has(trackedKey)) {
      lastFocusAnchorRef.current = capturePaneFocusAnchor(model, trackedKey);
    }
    return;
  }
  if (trackedKey === undefined) {
    return;
  }
  const droppedToBody = typeof document !== "undefined" && document.activeElement === document.body;
  const pinnedRecovery = droppedToBody && isPaneActive ? resolvePinnedRecoveryKey?.(trackedKey) : undefined;
  const recovered =
    pinnedRecovery !== undefined && model.sitesByKey.has(pinnedRecovery)
      ? pinnedRecovery
      : droppedToBody && isPaneActive
        ? resolvePaneFocusRecovery(model, lastFocusAnchorRef.current)
        : undefined;
  focusedPathKeyRef.current = recovered;
  lastFocusAnchorRef.current = recovered === undefined ? undefined : capturePaneFocusAnchor(model, recovered);
  if (recovered !== undefined) {
    focusPath(recovered, 0);
  }
}

export type PaneVimSurfaceHookArgs = Readonly<{
  optionsRef: { current: PaneSelectionOptions };
  getModel: () => PaneNavigationModel;
  getSelection: () => OutlineSelection;
  setSelection: (next: OutlineSelection) => void;
  getLiveFocusedPathKey: () => string | undefined;
  getRememberedFocusedPathKey: () => string | undefined;
  setFocusedPathKey: (pathKey: string) => void;
  getNavLane: () => PaneNavLane | undefined;
  setNavLane: (lane: PaneNavLane | undefined) => void;
  getSideRow?: () => string | undefined;
  setSideRow?: (rowKey: string | undefined) => void;
  activateSite: (siteKey: string) => boolean;
}>;

export type PaneFocusScopeArgs = PaneVimSurfaceHookArgs &
  Readonly<{
    paneScopeId: string;
    host: CommandHostApi;
    replica: EditorWorkspace;
    getSiteHandlers: (siteKey: string) => PaneSiteHandlers | undefined;
    stepSelection: (fallbackPathKey: string, direction: "up" | "down") => boolean;
    navigateVertical: (fromPathKey: string, direction: "up" | "down", range: LineRange) => boolean;
    navigateHorizontal: (fromPathKey: string, direction: "left" | "right") => boolean;
    navigateTab: (fromPathKey: string, direction: "next" | "prev") => boolean;
    clearSelection: () => void;
    buildRowsTarget: () => CommandTarget;
    copyRows: (event: ClipboardEvent) => boolean;
    focusPane: () => boolean;
  }>;

export function createPaneFocusScope(args: PaneFocusScopeArgs): FocusScope<SurfaceScopeData> {
  const vimSurface = buildPaneVimSurfaceForHook(args);
  const focusKey = () => {
    const sel = args.getSelection();
    return (
      (sel.selection.kind === "items" ? sel.selection.focusKey : undefined) ??
      args.getLiveFocusedPathKey() ??
      args.getRememberedFocusedPathKey()
    );
  };
  const resolveTarget = (domTarget: HTMLElement | null) =>
    resolvePaneSiteTarget(domTarget, {
      getSiteHandlers: args.getSiteHandlers,
      navigateVertical: args.navigateVertical,
      navigateHorizontal: args.navigateHorizontal,
      navigateTab: args.navigateTab,
    });
  return {
    id: args.paneScopeId,
    onDeactivate: () => args.clearSelection(),
    data: {
      region: "main",
      paneId: args.paneScopeId,
      focus: args.focusPane,
      hasSelection: () => hasSelection(args.getSelection()),
      getKeyContext: () => ({
        focusRegion: "main",
        hasSelection: hasSelection(args.getSelection()),
        readOnly: args.optionsRef.current.isTrashRoot || args.optionsRef.current.closing,
      }),
      resolveTarget,
      handleAction: (action) =>
        executeSelectedRowsAction(action, {
          hasSelection: hasSelection(args.getSelection()),
          stepSelection: (dir) => {
            const key = focusKey();
            return key === undefined ? false : args.stepSelection(key, dir);
          },
          moveFromSelection: (dir) => {
            const key = focusKey();
            if (key === undefined) {
              return false;
            }
            args.clearSelection();
            return args.navigateVertical(key, dir, { start: 0, end: 0 });
          },
          executeSelectedCommand: (id: RegistryCommandId) =>
            args.host.executeCommand(id, args.buildRowsTarget(), args.replica),
        }),
      getTarget: () => {
        const target = args.buildRowsTarget();
        return target.rowContext === undefined ? undefined : target;
      },
      getReplica: () => args.replica,
      copySelectedRows: (event) => args.copyRows(event),
      clearSelection: args.clearSelection,
      vimSurface,
    },
  };
}

export function buildPaneVimSurfaceForHook(args: PaneVimSurfaceHookArgs): VimOuterSurface {
  const opt = () => args.optionsRef.current;
  return createPaneVimSurface({
    replica: opt().replica,
    paneRoot: opt().paneRoot,
    isTrashRoot: opt().isTrashRoot,
    closing: () => opt().closing,
    getModel: args.getModel,
    getSelection: args.getSelection,
    setSelection: args.setSelection,
    getFocusedPathKey: args.getLiveFocusedPathKey,
    getRememberedPathKey: args.getRememberedFocusedPathKey,
    setFocusedPathKey: args.setFocusedPathKey,
    getNavLane: args.getNavLane,
    setNavLane: args.setNavLane,
    getSideRow: args.getSideRow,
    setSideRow: args.setSideRow,
    captureVerticalGoal: (range) => opt().captureVerticalGoal(range),
    getVerticalGoalTarget: () => opt().getVerticalGoalTarget(),
    resetGoal: () => opt().resetGoal(),
    setGoalStickyEnd: () => opt().setGoalStickyEnd(),
    directFocus: (node, offset, end, pathKey) => opt().directFocus(node, offset, end, pathKey),
    moveFocusVerticalPath: (pathKey, dir, range, fallback, opts) =>
      opt().moveFocusVerticalPath(pathKey, dir, range, fallback, opts),
    stepWrappedVertical: (pathKey, dir, target) => opt().focusController.stepWrappedVertical(pathKey, dir, target),
    focusPath: (pathKey, offset, end, opts) => opt().focusPath(pathKey, offset, end, opts),
    setExpanded: (pathKey, open) => opt().setExpanded(pathKey, open),
    activateDraft: (parentPathKey) => opt().activateDraft?.(parentPathKey),
    pinEditRow: (row) => opt().pinEditRow?.(row),
    rebindInsertTarget: (fromId, toId) => opt().host.vimHost.rebindInsertTarget(fromId, toId),
    activateSite: args.activateSite,
    history: (action) => opt().history(action),
  });
}
