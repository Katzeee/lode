// Purpose: Owns Pane-scoped three-state selection, marquee drag, aux-site registry, and the Pane's single FocusScope registration.

import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import type { CommandTarget } from "./commands/types.ts";
import type { LineRange } from "./line-editor.tsx";
import {
  clearSelection,
  EMPTY_SELECTION,
  hasSelection,
  isRowEffectivelySelected,
  selectSinglePath,
  type OutlineSelection,
} from "./outline-selection.ts";
import { PaneSiteRegistry } from "./pane-navigation-actions.ts";
import { nextSideSlotRowMemory, type PaneNavLane } from "./pane-navigation.ts";
import { flushAndReconcilePaneFocus } from "./pane-focus-reconcile.ts";
import {
  createPaneFocusScope,
  focusPaneContainer,
  resolveInnermostFocusedRowPathKey,
  shouldClearPaneSelectionOnFocus,
} from "./pane-focus-scope.ts";
import { buildPaneRowsTarget, type PaneSelectionOptions } from "./pane-rows-target.ts";
import {
  applyRowFocusSelection,
  dismissTextCaret,
  handlePaneRowMouseDown,
  reconcilePaneSelection,
  updateContextMenuAnchor,
} from "./pane-selection-range.ts";
import { useOutlineMarquee } from "./use-outline-marquee.ts";
import { usePaneNavigation } from "./use-pane-navigation.ts";
import { capturePaneFocusAnchor, type PaneFocusAnchor } from "./vim-pane-track.ts";
import type { TreeRow } from "./workspace-helpers.ts";

export type { RegisteredPaneView } from "./pane-rows-target.ts";

export function usePaneSelection(options: PaneSelectionOptions) {
  const { host, replica, paneRoot, paneRef, focusController } = options;
  const paneScopeId = useId();
  const [selection, setSelection] = useState<OutlineSelection>(EMPTY_SELECTION);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const focusedPathKeyRef = useRef<string | undefined>(undefined);
  const lastFocusAnchorRef = useRef<PaneFocusAnchor | undefined>(undefined);
  const navLaneRef = useRef<PaneNavLane | undefined>(undefined);
  const sideRowRef = useRef<string | undefined>(undefined);
  const pendingRetainPaths = useRef<readonly string[] | undefined>(undefined);
  const registry = useMemo(() => new PaneSiteRegistry(), []);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const recordFocusedPath = useCallback(
    (pathKey: string | undefined) => {
      focusedPathKeyRef.current = pathKey;
      sideRowRef.current = nextSideSlotRowMemory(registry.getModel(), pathKey, sideRowRef.current);
    },
    [registry],
  );

  const applyReconciledSelection = useCallback((allRows: readonly TreeRow[], retained?: readonly string[]) => {
    setSelection((cur) => {
      const next = reconcilePaneSelection(cur, allRows, retained);
      if (next.focusKey !== undefined) {
        focusedPathKeyRef.current = next.focusKey;
      }
      return next.selection;
    });
  }, []);

  const reconcileSelection = useCallback(() => {
    const allRows = registry.getModel().all.map((entry) => entry.row);
    const retained = pendingRetainPaths.current;
    if (retained !== undefined) {
      const retainedSet = new Set(retained);
      if (allRows.some((row) => retainedSet.has(row.pathKey)) || !replica.hasPendingSubscriptionUpdates) {
        pendingRetainPaths.current = undefined;
      }
    }
    applyReconciledSelection(allRows, retained);
  }, [applyReconciledSelection, registry, replica]);

  /** Runs ONCE at the Pane tail after all child views & editors commit. */
  const reconcileFocus = useCallback(() => {
    flushAndReconcilePaneFocus({
      replica,
      focusController,
      model: registry.getModel(),
      container: paneRef.current,
      isPaneActive: host.scopeRegistry.getActivePath()[0]?.id === paneScopeId,
      focusedPathKeyRef,
      lastFocusAnchorRef,
      resolvePinnedRecoveryKey: (vanishedKey) => optionsRef.current.resolvePinnedRecoveryKey?.(vanishedKey),
      focusPath: (pathKey, offset, end) => optionsRef.current.focusPath(pathKey, offset, end),
    });
  }, [focusController, host.scopeRegistry, paneRef, paneScopeId, registry, replica]);

  const clearFocus = useCallback(() => {
    focusedPathKeyRef.current = lastFocusAnchorRef.current = navLaneRef.current = sideRowRef.current = undefined;
  }, []);

  useEffect(() => {
    setSelection(EMPTY_SELECTION);
    clearFocus();
  }, [clearFocus, replica, paneRoot]);

  const selectionActive = hasSelection(selection);
  useEffect(() => {
    if (!selectionActive) {
      return;
    }
    const onDocumentFocusIn = (event: FocusEvent) => {
      if (shouldClearPaneSelectionOnFocus(selectionRef.current, paneRef.current, event.target)) {
        setSelection((cur) => clearSelection(cur));
      }
    };
    document.addEventListener("focusin", onDocumentFocusIn);
    return () => document.removeEventListener("focusin", onDocumentFocusIn);
  }, [paneRef, selectionActive]);

  const activatePane = useCallback(() => host.scopeRegistry.activate(paneScopeId), [host.scopeRegistry, paneScopeId]);
  const clearRowSelection = useCallback(() => setSelection((cur) => clearSelection(cur)), []);
  const selectSingle = useCallback((pathKey: string) => {
    setSelection((cur) => selectSinglePath(pathKey, cur));
    focusedPathKeyRef.current = pathKey;
  }, []);
  const retainSelectionPaths = useCallback(
    (paths: readonly string[]) => {
      const allRows = registry.getModel().all.map((entry) => entry.row);
      const retainedSet = new Set(paths);
      if (allRows.some((row) => retainedSet.has(row.pathKey))) {
        pendingRetainPaths.current = undefined;
        applyReconciledSelection(allRows, paths);
      } else {
        pendingRetainPaths.current = paths;
      }
    },
    [applyReconciledSelection, registry],
  );
  const onContextMenuOpenChange = useCallback(
    (row: TreeRow, open: boolean) => setSelection((cur) => updateContextMenuAnchor(cur, row.pathKey, open)),
    [],
  );

  const nav = usePaneNavigation({
    replica,
    paneRef,
    registry,
    optionsRef,
    selectionRef,
    focusedPathKeyRef,
    navLaneRef,
    sideRowRef,
    setFocusedPathKey: recordFocusedPath,
    setSelection,
    clearRowSelection,
  });

  const buildRowsTarget = useCallback(
    (
      overrideFocused?: TreeRow,
      overrideSelected?: readonly TreeRow[],
      caretRange?: LineRange,
      overrideSelectedTopLevel?: readonly TreeRow[],
    ): CommandTarget =>
      buildPaneRowsTarget(
        {
          ...optionsRef.current,
          model: registry.getModel(),
          views: registry.views,
          selection: selectionRef.current,
          focusedPathKey: resolveInnermostFocusedRowPathKey(paneRef.current) ?? focusedPathKeyRef.current,
          navigateVertical: nav.navigateVertical,
          navigateHorizontal: nav.navigateHorizontal,
          navigateTab: nav.navigateTab,
          resetGoal: nav.resetNavMemory,
          selectSingle,
          selectAll: nav.selectAll,
          clearSelection: clearRowSelection,
          retainSelectionPaths,
        },
        overrideFocused,
        overrideSelected,
        caretRange,
        overrideSelectedTopLevel,
      ),
    // prettier-ignore
    [clearRowSelection, nav.navigateHorizontal, nav.navigateTab, nav.navigateVertical, nav.resetNavMemory, nav.selectAll, paneRef, registry, retainSelectionPaths, selectSingle],
  );

  const buildMenuTarget = useCallback(
    (row: TreeRow): CommandTarget => {
      const target = buildRowsTarget();
      const partOfSel =
        (target.selection?.selectedCount ?? 0) > 1 && isRowEffectivelySelected(selectionRef.current, row.pathKey);
      return partOfSel ? buildRowsTarget(row) : buildRowsTarget(row, [], undefined, []);
    },
    [buildRowsTarget],
  );
  const focusItem = useCallback(
    (key: string, anchorKey?: string) => {
      focusController.abortPending();
      optionsRef.current.clearPinnedEditRow?.(key);
      setSelection((cur) => applyRowFocusSelection(cur, key));
      recordFocusedPath(key);
      const model = registry.getModel();
      if (anchorKey !== undefined && model.byPathKey.has(anchorKey)) {
        lastFocusAnchorRef.current = capturePaneFocusAnchor(model, anchorKey);
      }
      activatePane();
    },
    [activatePane, focusController, recordFocusedPath, registry],
  );
  const onRowFocus = useCallback((row: TreeRow) => focusItem(row.pathKey, row.pathKey), [focusItem]);
  const onSiteFocus = useCallback(
    (siteKey: string) => focusItem(siteKey, registry.getModel().sitesByKey.get(siteKey)?.hostRowPathKey),
    [focusItem, registry],
  );
  const onRowMouseDown = useCallback(
    (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => {
      navLaneRef.current = undefined;
      handlePaneRowMouseDown({
        model: registry.getModel(),
        row,
        event,
        focusController,
        selection: selectionRef.current,
        focusedPathKeyRef,
        activatePane,
        setSelection,
      });
    },
    [activatePane, focusController, registry, replica],
  );
  const { onViewRootMouseDown } = useOutlineMarquee({
    paneRef,
    getSpineKeys: registry.getSpineKeys,
    selectionRef,
    onActivatePane: activatePane,
    dismissTextCaret,
    setRawSelection: setSelection,
  });
  const focusPane = useCallback(
    () =>
      focusPaneContainer(
        paneRef.current,
        focusedPathKeyRef.current,
        registry.getModel().spine[0]?.pathKey,
        activatePane,
      ),
    [activatePane, paneRef, registry],
  );

  useEffect(
    () =>
      host.scopeRegistry.register(
        createPaneFocusScope({
          paneScopeId,
          host,
          replica,
          optionsRef,
          getModel: registry.getModel,
          getSelection: () => selectionRef.current,
          setSelection: (next) => {
            selectionRef.current = next;
            setSelection(next);
          },
          getLiveFocusedPathKey: () => resolveInnermostFocusedRowPathKey(paneRef.current),
          getRememberedFocusedPathKey: () => focusedPathKeyRef.current,
          setFocusedPathKey: recordFocusedPath,
          getNavLane: () => navLaneRef.current,
          setNavLane: (lane) => void (navLaneRef.current = lane),
          getSideRow: () => sideRowRef.current,
          setSideRow: (rowKey) => void (sideRowRef.current = rowKey),
          activateSite: registry.activateSite,
          getSiteHandlers: registry.getSiteHandlers,
          stepSelection: nav.stepSelection,
          navigateVertical: nav.navigateVertical,
          navigateHorizontal: nav.navigateHorizontal,
          navigateTab: nav.navigateTab,
          buildRowsTarget,
          copyRows: nav.copyRows,
          focusPane,
          clearSelection: clearRowSelection,
        }),
      ),
    // prettier-ignore
    [buildRowsTarget, clearRowSelection, focusPane, host, nav.copyRows, nav.navigateHorizontal, nav.navigateTab, nav.navigateVertical, nav.stepSelection, options.isTrashRoot, paneRef, paneRoot, paneScopeId, recordFocusedPath, registry, replica],
  );

  return useMemo(
    () => ({
      paneScopeId,
      selection,
      ...nav,
      syncView: registry.syncView,
      unregisterView: registry.unregisterView,
      syncAuxSite: registry.syncAuxSite,
      unregisterAuxSite: registry.unregisterAuxSite,
      registerSiteHandlers: registry.registerSiteHandlers,
      reconcileSelection,
      reconcileFocus,
      activatePane,
      clearSelection: clearRowSelection,
      clearFocus,
      retainSelectionPaths,
      buildRowsTarget,
      buildMenuTarget,
      onRowFocus,
      onSiteFocus,
      onRowMouseDown,
      onContextMenuOpenChange,
      onViewRootMouseDown,
    }),
    // prettier-ignore
    [activatePane, buildMenuTarget, buildRowsTarget, clearFocus, clearRowSelection, nav, onContextMenuOpenChange, onRowFocus, onRowMouseDown, onSiteFocus, onViewRootMouseDown, paneScopeId, reconcileFocus, reconcileSelection, registry, retainSelectionPaths, selection],
  );
}

export type PaneSelectionController = ReturnType<typeof usePaneSelection>;
