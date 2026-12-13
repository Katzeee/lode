// Purpose: Owns Pane-scoped three-state selection, unified vertical/horizontal/Tab navigation across nested views and slot controls, marquee drag, and the Pane's single FocusScope registration.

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
import {
  buildOrderedPaneModel,
  buildPaneNavRuntime,
  copySelectedPaneRows,
  runPaneHorizontalNavigation,
  runPaneTabNavigation,
  runPaneVerticalNavigation,
  selectAllRowsInPane,
  stepPaneSelectionWithCaret,
} from "./pane-navigation-actions.ts";
import type { PaneNavigationModel, PaneNavLane, PaneSlotControl } from "./pane-navigation.ts";
import {
  createPaneFocusScope,
  dismissTextCaret,
  focusPaneContainer,
  handlePaneRowMouseDown,
  reconcilePaneFocusAfterCommit,
  resolveInnermostFocusedRowPathKey,
  shouldClearPaneSelectionOnFocus,
} from "./pane-focus-scope.ts";
import { buildPaneRowsTarget, type PaneSelectionOptions, type RegisteredPaneView } from "./pane-rows-target.ts";
import { applyRowFocusSelection, reconcilePaneSelection, updateContextMenuAnchor } from "./pane-selection-range.ts";
import { useOutlineMarquee } from "./use-outline-marquee.ts";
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
  const pendingRetainPaths = useRef<readonly string[] | undefined>(undefined);
  const viewsRef = useRef<Map<string, RegisteredPaneView>>(new Map());
  const controlsRef = useRef<Map<string, PaneSlotControl>>(new Map());
  const nextOrderRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const getModel = useCallback(
    (): PaneNavigationModel => buildOrderedPaneModel(viewsRef.current, controlsRef.current),
    [],
  );
  const getSpineKeys = useCallback(
    (): ReadonlySet<string> => new Set(getModel().spine.map((e) => e.pathKey)),
    [getModel],
  );
  const syncView = useCallback((view: Omit<RegisteredPaneView, "order">): void => {
    const existing = viewsRef.current.get(view.viewId);
    viewsRef.current.set(view.viewId, { ...view, order: existing?.order ?? ++nextOrderRef.current });
  }, []);
  const unregisterView = useCallback((viewId: string): void => void viewsRef.current.delete(viewId), []);
  const syncSlotControl = useCallback((control: Omit<PaneSlotControl, "order">): void => {
    const existing = controlsRef.current.get(control.siteKey);
    controlsRef.current.set(control.siteKey, { ...control, order: existing?.order ?? ++nextOrderRef.current });
  }, []);
  const unregisterSlotControl = useCallback((siteKey: string): void => void controlsRef.current.delete(siteKey), []);
  const resetNavMemory = useCallback(() => {
    navLaneRef.current = undefined;
    optionsRef.current.resetGoal();
  }, []);

  const reconcileSelection = useCallback(() => {
    const model = getModel();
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
    reconcilePaneFocusAfterCommit({
      replica,
      model,
      container: paneRef.current,
      isPaneActive: host.scopeRegistry.getActivePath()[0]?.id === paneScopeId,
      focusedPathKeyRef,
      lastFocusAnchorRef,
      focusPath: (pathKey, offset, end) => optionsRef.current.focusPath(pathKey, offset, end),
    });
  }, [getModel, host.scopeRegistry, paneRef, paneScopeId, replica]);

  useEffect(() => {
    setSelection(EMPTY_SELECTION);
    focusedPathKeyRef.current = undefined;
    lastFocusAnchorRef.current = undefined;
    navLaneRef.current = undefined;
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

  const navRuntime = useCallback(
    () =>
      buildPaneNavRuntime({
        options: optionsRef.current,
        model: getModel(),
        selection: selectionRef.current,
        getNavLane: () => navLaneRef.current,
        setNavLane: (lane) => void (navLaneRef.current = lane),
        setFocusedPathKey: (pathKey) => void (focusedPathKeyRef.current = pathKey),
        clearSelection: clearRowSelection,
      }),
    [clearRowSelection, getModel],
  );
  const navigateVertical = useCallback(
    (fromPathKey: string, direction: "up" | "down", range: LineRange): boolean =>
      runPaneVerticalNavigation(navRuntime(), fromPathKey, direction, range),
    [navRuntime],
  );
  const navigateHorizontal = useCallback(
    (fromPathKey: string, direction: "left" | "right"): boolean =>
      runPaneHorizontalNavigation(navRuntime(), fromPathKey, direction),
    [navRuntime],
  );
  const navigateTab = useCallback(
    (fromPathKey: string, direction: "next" | "prev"): boolean =>
      runPaneTabNavigation(navRuntime(), fromPathKey, direction),
    [navRuntime],
  );

  const stepSelection = useCallback(
    (fallbackPathKey: string, direction: "up" | "down"): boolean => {
      const stepped = stepPaneSelectionWithCaret(replica, getModel(), selectionRef.current, fallbackPathKey, direction);
      if (stepped.next !== undefined) {
        setSelection(stepped.next);
        if (stepped.focusKey !== undefined) {
          focusedPathKeyRef.current = stepped.focusKey;
        }
      }
      return true;
    },
    [getModel, replica],
  );
  const selectAll = useCallback(
    (row?: TreeRow) => {
      const key = row?.pathKey ?? resolveInnermostFocusedRowPathKey(paneRef.current) ?? focusedPathKeyRef.current;
      setSelection((cur) => selectAllRowsInPane(cur, getModel(), key));
    },
    [getModel, paneRef],
  );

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
          model: getModel(),
          views: viewsRef.current,
          selection: selectionRef.current,
          focusedPathKey: resolveInnermostFocusedRowPathKey(paneRef.current) ?? focusedPathKeyRef.current,
          navigateVertical,
          navigateHorizontal,
          navigateTab,
          resetGoal: resetNavMemory,
          selectSingle,
          selectAll,
          clearSelection: clearRowSelection,
          retainSelectionPaths,
        },
        overrideFocused,
        overrideSelected,
        caretRange,
        overrideSelectedTopLevel,
      ),
    // prettier-ignore
    [clearRowSelection, getModel, navigateHorizontal, navigateTab, navigateVertical, paneRef, resetNavMemory, retainSelectionPaths, selectAll, selectSingle],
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
  const copyRows = useCallback(
    (event: ClipboardEvent, focused?: TreeRow): boolean =>
      copySelectedPaneRows(replica, getModel(), selectionRef.current, event, focused),
    [getModel, replica],
  );
  const onRowFocus = useCallback(
    (row: TreeRow) => {
      focusController.abortPending();
      setSelection((cur) => applyRowFocusSelection(cur, row.pathKey));
      focusedPathKeyRef.current = row.pathKey;
      lastFocusAnchorRef.current = capturePaneFocusAnchor(replica, getModel(), row.pathKey);
      activatePane();
    },
    [activatePane, focusController, getModel, replica],
  );
  const onSiteFocus = useCallback(
    (siteKey: string) => {
      focusController.abortPending();
      setSelection((cur) => applyRowFocusSelection(cur, siteKey));
      focusedPathKeyRef.current = siteKey;
      activatePane();
    },
    [activatePane, focusController],
  );
  const onRowMouseDown = useCallback(
    (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => {
      navLaneRef.current = undefined;
      handlePaneRowMouseDown({
        replica,
        model: getModel(),
        row,
        event,
        focusController,
        selection: selectionRef.current,
        focusedPathKeyRef,
        activatePane,
        setSelection,
      });
    },
    [activatePane, focusController, getModel, replica],
  );
  const { onViewRootMouseDown } = useOutlineMarquee({
    paneRef,
    getSpineKeys,
    selectionRef,
    onActivatePane: activatePane,
    dismissTextCaret,
    setRawSelection: setSelection,
  });
  const focusPane = useCallback(
    (): boolean =>
      focusPaneContainer(paneRef.current, focusedPathKeyRef.current, getModel().spine[0]?.pathKey, activatePane),
    [activatePane, getModel, paneRef],
  );

  useEffect(
    () =>
      host.scopeRegistry.register(
        createPaneFocusScope({
          paneScopeId,
          host,
          replica,
          optionsRef,
          getModel,
          getSelection: () => selectionRef.current,
          setSelection: (next) => {
            selectionRef.current = next;
            setSelection(next);
          },
          getLiveFocusedPathKey: () => resolveInnermostFocusedRowPathKey(paneRef.current),
          getRememberedFocusedPathKey: () => focusedPathKeyRef.current,
          setFocusedPathKey: (pathKey) => void (focusedPathKeyRef.current = pathKey),
          getNavLane: () => navLaneRef.current,
          setNavLane: (lane) => void (navLaneRef.current = lane),
          stepSelection,
          navigateVertical,
          buildRowsTarget,
          copyRows,
          focusPane,
          clearSelection: clearRowSelection,
        }),
      ),
    // prettier-ignore
    [buildRowsTarget, clearRowSelection, copyRows, focusPane, getModel, host, navigateVertical, options.isTrashRoot, paneRef, paneScopeId, replica, stepSelection],
  );

  return useMemo(
    () => ({
      paneScopeId,
      selection,
      syncView,
      unregisterView,
      syncSlotControl,
      unregisterSlotControl,
      resetNavMemory,
      reconcileSelection,
      activatePane,
      clearSelection: clearRowSelection,
      clearFocus,
      retainSelectionPaths,
      navigateVertical,
      navigateHorizontal,
      navigateTab,
      stepSelection,
      buildRowsTarget,
      buildMenuTarget,
      copyRows,
      onRowFocus,
      onSiteFocus,
      onRowMouseDown,
      onContextMenuOpenChange,
      onViewRootMouseDown,
    }),
    // prettier-ignore
    [activatePane, buildMenuTarget, buildRowsTarget, clearFocus, clearRowSelection, copyRows, navigateHorizontal, navigateTab, navigateVertical, onContextMenuOpenChange, onRowFocus, onRowMouseDown, onSiteFocus, onViewRootMouseDown, paneScopeId, reconcileSelection, resetNavMemory, retainSelectionPaths, selection, stepSelection, syncSlotControl, syncView, unregisterSlotControl, unregisterView],
  );
}

export type PaneSelectionController = ReturnType<typeof usePaneSelection>;
