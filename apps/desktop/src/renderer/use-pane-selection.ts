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
import {
  createPaneFocusScope,
  focusPaneContainer,
  reconcilePaneFocusAfterCommit,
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

  const reconcileSelection = useCallback(() => {
    const model = registry.getModel();
    const retained = pendingRetainPaths.current;
    pendingRetainPaths.current = undefined;
    setSelection((cur) => {
      const next = reconcilePaneSelection(
        cur,
        model.all.map((entry) => entry.row),
        retained,
      );
      if (next.focusKey !== undefined) {
        focusedPathKeyRef.current = next.focusKey;
      }
      return next.selection;
    });
  }, [registry]);

  /** Runs ONCE at the Pane root after all child views & editors commit and after command focus flushing. */
  const reconcileFocus = useCallback(() => {
    reconcilePaneFocusAfterCommit({
      replica,
      model: registry.getModel(),
      container: paneRef.current,
      isPaneActive: host.scopeRegistry.getActivePath()[0]?.id === paneScopeId,
      focusedPathKeyRef,
      lastFocusAnchorRef,
      resolvePinnedRecoveryKey: (vanishedKey) => optionsRef.current.resolvePinnedRecoveryKey?.(vanishedKey),
      focusPath: (pathKey, offset, end) => optionsRef.current.focusPath(pathKey, offset, end),
    });
  }, [host.scopeRegistry, paneRef, paneScopeId, registry, replica]);

  useEffect(() => {
    setSelection(EMPTY_SELECTION);
    focusedPathKeyRef.current = undefined;
    lastFocusAnchorRef.current = undefined;
    navLaneRef.current = undefined;
    sideRowRef.current = undefined;
  }, [replica, paneRoot]);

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
  const clearFocus = useCallback(() => {
    focusedPathKeyRef.current = undefined;
    lastFocusAnchorRef.current = undefined;
    navLaneRef.current = undefined;
    sideRowRef.current = undefined;
  }, []);
  const selectSingle = useCallback((pathKey: string) => {
    setSelection((cur) => selectSinglePath(pathKey, cur));
    focusedPathKeyRef.current = pathKey;
  }, []);
  const retainSelectionPaths = useCallback((paths: readonly string[]) => void (pendingRetainPaths.current = paths), []);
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
  const onRowFocus = useCallback(
    (row: TreeRow) => {
      focusController.abortPending();
      optionsRef.current.clearPinnedEditRow?.(row.pathKey);
      setSelection((cur) => applyRowFocusSelection(cur, row.pathKey));
      recordFocusedPath(row.pathKey);
      lastFocusAnchorRef.current = capturePaneFocusAnchor(replica, registry.getModel(), row.pathKey);
      activatePane();
    },
    [activatePane, focusController, recordFocusedPath, registry, replica],
  );
  const onSiteFocus = useCallback(
    (siteKey: string) => {
      focusController.abortPending();
      optionsRef.current.clearPinnedEditRow?.(siteKey);
      setSelection((cur) => applyRowFocusSelection(cur, siteKey));
      recordFocusedPath(siteKey);
      const model = registry.getModel();
      const hostKey = model.sitesByKey.get(siteKey)?.hostRowPathKey;
      if (hostKey !== undefined && model.byPathKey.has(hostKey)) {
        lastFocusAnchorRef.current = capturePaneFocusAnchor(replica, model, hostKey);
      }
      activatePane();
    },
    [activatePane, focusController, recordFocusedPath, registry, replica],
  );
  const onRowMouseDown = useCallback(
    (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => {
      navLaneRef.current = undefined;
      handlePaneRowMouseDown({
        replica,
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
    (): boolean =>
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
      syncView: registry.syncView,
      unregisterView: registry.unregisterView,
      syncAuxSite: registry.syncAuxSite,
      unregisterAuxSite: registry.unregisterAuxSite,
      registerSiteHandlers: registry.registerSiteHandlers,
      resetNavMemory: nav.resetNavMemory,
      reconcileSelection,
      reconcileFocus,
      activatePane,
      clearSelection: clearRowSelection,
      clearFocus,
      retainSelectionPaths,
      navigateVertical: nav.navigateVertical,
      navigateHorizontal: nav.navigateHorizontal,
      navigateTab: nav.navigateTab,
      stepSelection: nav.stepSelection,
      buildRowsTarget,
      buildMenuTarget,
      copyRows: nav.copyRows,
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
