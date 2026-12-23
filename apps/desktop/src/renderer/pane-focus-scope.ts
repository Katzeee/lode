// Purpose: Provides Pane FocusScope creation, Pane DOM focus restoration, and focus-boundary helpers for usePaneSelection.

import type { MouseEvent as ReactMouseEvent } from "react";
import type { Workspace } from "@lode/core";
import type { FocusScope } from "@cairn/input";
import type { CommandHostApi, SurfaceScopeData } from "./command-host-types.ts";
import type { CommandTarget, RegistryCommandId } from "./commands/types.ts";
import type { FocusController } from "./focus-controller.ts";
import type { LineRange } from "./line-editor.tsx";
import { dispatchSelectedRowsKeyDown } from "./outline-actions.ts";
import { hasSelection, shouldClearSelectionOnFocusTarget, type OutlineSelection } from "./outline-selection.ts";
import type { PaneNavigationModel, PaneNavLane } from "./pane-navigation.ts";
import type { PaneSelectionOptions } from "./pane-rows-target.ts";
import { resolveRowClickSelection } from "./pane-selection-range.ts";
import { createPaneVimSurface } from "./vim-pane-ops.ts";
import { capturePaneFocusAnchor, resolvePaneFocusRecovery, type PaneFocusAnchor } from "./vim-pane-track.ts";
import type { VimOuterSurface } from "./vim-surface.ts";
import type { TreeRow } from "./workspace-helpers.ts";

export function dismissTextCaret(): void {
  if (document.activeElement instanceof HTMLElement && document.activeElement.closest('[role="textbox"]') !== null) {
    document.activeElement.blur();
  }
  window.getSelection()?.removeAllRanges();
}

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
    replica: Workspace;
    model: PaneNavigationModel;
    container: HTMLElement | null;
    isPaneActive: boolean;
    focusedPathKeyRef: { current: string | undefined };
    lastFocusAnchorRef: { current: PaneFocusAnchor | undefined };
    focusPath: (pathKey: string, offset: number, end?: number) => void;
  }>,
): void {
  const { replica, model, container, isPaneActive, focusedPathKeyRef, lastFocusAnchorRef, focusPath } = args;
  const liveDomKey = resolveInnermostFocusedRowPathKey(container);
  if (liveDomKey !== undefined && model.sitesByKey.has(liveDomKey)) {
    focusedPathKeyRef.current = liveDomKey;
    if (model.byPathKey.has(liveDomKey)) {
      lastFocusAnchorRef.current = capturePaneFocusAnchor(replica, model, liveDomKey);
    }
    return;
  }
  const trackedKey = focusedPathKeyRef.current;
  if (trackedKey !== undefined && model.sitesByKey.has(trackedKey)) {
    if (model.byPathKey.has(trackedKey)) {
      lastFocusAnchorRef.current = capturePaneFocusAnchor(replica, model, trackedKey);
    }
    return;
  }
  if (trackedKey === undefined) {
    return;
  }
  const droppedToBody = typeof document !== "undefined" && document.activeElement === document.body;
  const recovered =
    droppedToBody && isPaneActive ? resolvePaneFocusRecovery(replica, model, lastFocusAnchorRef.current) : undefined;
  focusedPathKeyRef.current = recovered;
  lastFocusAnchorRef.current = recovered === undefined ? undefined : capturePaneFocusAnchor(replica, model, recovered);
  if (recovered !== undefined) {
    focusPath(recovered, 0);
  }
}

/** Handles left-button row mousedown, applying Shift/Cmd selection modifiers and activating the Pane. */
export function handlePaneRowMouseDown(
  args: Readonly<{
    replica: Workspace;
    model: PaneNavigationModel;
    row: TreeRow;
    event: ReactMouseEvent<HTMLDivElement>;
    focusController: FocusController;
    selection: OutlineSelection;
    focusedPathKeyRef: { current: string | undefined };
    activatePane: () => void;
    setSelection: (next: OutlineSelection) => void;
  }>,
): void {
  const { replica, model, row, event, focusController, selection, focusedPathKeyRef, activatePane, setSelection } =
    args;
  if (event.button !== 0) {
    return;
  }
  if (event.target instanceof Element && event.target.closest("[data-outline-row]") !== event.currentTarget) {
    return;
  }
  focusController.abortPending();
  activatePane();
  const shift = event.shiftKey;
  const toggle = !shift && (event.metaKey || event.ctrlKey);
  if (shift || toggle) {
    event.preventDefault();
    event.stopPropagation();
    dismissTextCaret();
  }
  const next = resolveRowClickSelection(replica, model, selection, focusedPathKeyRef.current, row.pathKey, {
    shift,
    toggle,
  });
  if (next !== undefined) {
    setSelection(next);
  }
  focusedPathKeyRef.current = row.pathKey;
}

export function createPaneFocusScope(
  args: Readonly<{
    paneScopeId: string;
    host: CommandHostApi;
    replica: Workspace;
    optionsRef: { current: PaneSelectionOptions };
    getModel: () => PaneNavigationModel;
    getSelection: () => OutlineSelection;
    setSelection: (next: OutlineSelection) => void;
    getLiveFocusedPathKey: () => string | undefined;
    getRememberedFocusedPathKey: () => string | undefined;
    setFocusedPathKey: (pathKey: string) => void;
    getNavLane: () => PaneNavLane | undefined;
    setNavLane: (lane: PaneNavLane | undefined) => void;
    activateSite: (siteKey: string) => boolean;
    stepSelection: (fallbackPathKey: string, direction: "up" | "down") => boolean;
    navigateVertical: (fromPathKey: string, direction: "up" | "down", range: LineRange) => boolean;
    clearSelection: () => void;
    buildRowsTarget: () => CommandTarget;
    copyRows: (event: ClipboardEvent) => boolean;
    focusPane: () => boolean;
  }>,
): FocusScope<SurfaceScopeData> {
  const vimSurface = buildPaneVimSurfaceForHook(args);
  const focusKey = () => {
    const sel = args.getSelection();
    return (
      (sel.selection.kind === "items" ? sel.selection.focusKey : undefined) ??
      args.getLiveFocusedPathKey() ??
      args.getRememberedFocusedPathKey()
    );
  };
  return {
    id: args.paneScopeId,
    onKeyDown: (event) => {
      if (args.host.vimHost.enabled && args.host.vimHost.handleKeyDown(event, { outer: vimSurface })) {
        return true;
      }
      return dispatchSelectedRowsKeyDown(event, {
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
      });
    },
    onDeactivate: () => args.clearSelection(),
    data: {
      region: "main",
      paneId: args.paneScopeId,
      focus: args.focusPane,
      hasSelection: () => hasSelection(args.getSelection()),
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

/** Binds the Pane's live refs and callbacks to `createPaneVimSurface`. */
export function buildPaneVimSurfaceForHook(
  args: Readonly<{
    optionsRef: { current: PaneSelectionOptions };
    getModel: () => PaneNavigationModel;
    getSelection: () => OutlineSelection;
    setSelection: (next: OutlineSelection) => void;
    getLiveFocusedPathKey: () => string | undefined;
    getRememberedFocusedPathKey: () => string | undefined;
    setFocusedPathKey: (pathKey: string) => void;
    getNavLane: () => PaneNavLane | undefined;
    setNavLane: (lane: PaneNavLane | undefined) => void;
    activateSite: (siteKey: string) => boolean;
  }>,
): VimOuterSurface {
  const { optionsRef } = args;
  return createPaneVimSurface({
    replica: optionsRef.current.replica,
    paneRoot: optionsRef.current.paneRoot,
    isTrashRoot: optionsRef.current.isTrashRoot,
    closing: () => optionsRef.current.closing,
    getModel: args.getModel,
    getSelection: args.getSelection,
    setSelection: args.setSelection,
    getFocusedPathKey: args.getLiveFocusedPathKey,
    getRememberedPathKey: args.getRememberedFocusedPathKey,
    setFocusedPathKey: args.setFocusedPathKey,
    getNavLane: args.getNavLane,
    setNavLane: args.setNavLane,
    captureVerticalGoal: (range) => optionsRef.current.captureVerticalGoal(range),
    getVerticalGoalTarget: () => optionsRef.current.getVerticalGoalTarget(),
    resetGoal: () => optionsRef.current.resetGoal(),
    setGoalStickyEnd: () => optionsRef.current.setGoalStickyEnd(),
    directFocus: (node, offset, end, pathKey) => optionsRef.current.directFocus(node, offset, end, pathKey),
    moveFocusVerticalPath: (pathKey, direction, range, fallbackPathKey, options) =>
      optionsRef.current.moveFocusVerticalPath(pathKey, direction, range, fallbackPathKey, options),
    stepWrappedVertical: (pathKey, direction, target) =>
      optionsRef.current.focusController.stepWrappedVertical(pathKey, direction, target),
    focusPath: (pathKey, offset, end, options) => optionsRef.current.focusPath(pathKey, offset, end, options),
    setExpanded: (pathKey, open) => optionsRef.current.setExpanded(pathKey, open),
    activateSite: args.activateSite,
    history: (action) => optionsRef.current.history(action),
  });
}
