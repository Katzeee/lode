// Purpose: Owns Pane-scoped three-state selection, unified vertical navigation across nested views, marquee drag, and the Pane's single FocusScope registration.

import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { writeCopiedRows } from "./clipboard.ts";
import type { CommandTarget } from "./commands/types.ts";
import type { LineRange } from "./line-editor.tsx";
import {
  clearSelection,
  EMPTY_SELECTION,
  hasSelection,
  isRowEffectivelySelected,
  pruneSelection,
  resolveTopLevelRows,
  selectSinglePath,
  type OutlineSelection,
} from "./outline-selection.ts";
import { buildPaneNavigationModel, resolvePaneVerticalTarget, type PaneNavigationModel } from "./pane-navigation.ts";
import {
  compareDomOrder,
  createPaneFocusScope,
  dismissTextCaret,
  focusPaneContainer,
  resolveInnermostFocusedRowPathKey,
  shouldClearPaneSelectionOnFocus,
} from "./pane-focus-scope.ts";
import { buildPaneRowsTarget, type PaneSelectionOptions, type RegisteredPaneView } from "./pane-rows-target.ts";
import {
  applyRowFocusSelection,
  reconcilePaneSelection,
  resolveRowClickSelection,
  selectAllInPane,
  stepPaneSelection,
  updateContextMenuAnchor,
} from "./pane-selection-range.ts";
import { useOutlineMarquee } from "./use-outline-marquee.ts";
import type { TreeRow } from "./workspace-helpers.ts";

export type { RegisteredPaneView } from "./pane-rows-target.ts";

export function usePaneSelection(options: PaneSelectionOptions) {
  const { host, replica, paneRoot, paneRef, focusController, moveFocusVerticalPath } = options;
  const paneScopeId = useId();
  const [selection, setSelection] = useState<OutlineSelection>(EMPTY_SELECTION);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const focusedPathKeyRef = useRef<string | undefined>(undefined);
  const pendingRetainPaths = useRef<readonly string[] | undefined>(undefined);
  const viewsRef = useRef<Map<string, RegisteredPaneView>>(new Map());
  const nextOrderRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const getModel = useCallback((): PaneNavigationModel => {
    const entries = [...viewsRef.current.values()];
    entries.sort((a, b) => compareDomOrder(a.getElement(), b.getElement()) || a.order - b.order);
    return buildPaneNavigationModel(entries.map((entry, index) => ({ ...entry, order: index })));
  }, []);

  const getAllRows = useCallback((): readonly TreeRow[] => getModel().all.map((entry) => entry.row), [getModel]);
  const getSpineKeys = useCallback(
    (): ReadonlySet<string> => new Set(getModel().spine.map((entry) => entry.pathKey)),
    [getModel],
  );

  const syncView = useCallback((view: Omit<RegisteredPaneView, "order">): void => {
    const existing = viewsRef.current.get(view.viewId);
    viewsRef.current.set(view.viewId, { ...view, order: existing?.order ?? ++nextOrderRef.current });
  }, []);
  const unregisterView = useCallback((viewId: string): void => void viewsRef.current.delete(viewId), []);

  const reconcileSelection = useCallback(() => {
    const allRows = getAllRows();
    const retained = pendingRetainPaths.current;
    pendingRetainPaths.current = undefined;
    setSelection((cur) => {
      const next = reconcilePaneSelection(cur, allRows, retained);
      if (next.focusKey !== undefined) {
        focusedPathKeyRef.current = next.focusKey;
      }
      return next.selection;
    });
  }, [getAllRows]);

  useEffect(() => {
    setSelection(EMPTY_SELECTION);
    focusedPathKeyRef.current = undefined;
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
  const clearFocus = useCallback(() => void (focusedPathKeyRef.current = undefined), []);
  const selectSingle = useCallback((pathKey: string) => {
    setSelection((cur) => selectSinglePath(pathKey, cur));
    focusedPathKeyRef.current = pathKey;
  }, []);
  const retainSelectionPaths = useCallback((paths: readonly string[]) => void (pendingRetainPaths.current = paths), []);
  const onContextMenuOpenChange = useCallback(
    (row: TreeRow, open: boolean) => setSelection((cur) => updateContextMenuAnchor(cur, row.pathKey, open)),
    [],
  );

  const navigateVertical = useCallback(
    (fromPathKey: string, direction: "up" | "down", range: LineRange): boolean => {
      const target = resolvePaneVerticalTarget(replica, getModel(), fromPathKey, direction);
      return target !== undefined && moveFocusVerticalPath(target.pathKey, direction, range, target.fallbackPathKey);
    },
    [getModel, moveFocusVerticalPath, replica],
  );

  const stepSelection = useCallback(
    (fallbackPathKey: string, direction: "up" | "down"): boolean => {
      const model = getModel();
      const before = pruneSelection(
        selectionRef.current,
        model.all.map((entry) => entry.row),
      );
      const next = stepPaneSelection(replica, before, model, fallbackPathKey, direction);
      if (next !== before) {
        setSelection(next);
        if (next.selection.kind === "items" && next.selection.focusKey !== undefined) {
          focusedPathKeyRef.current = next.selection.focusKey;
        }
      }
      window.getSelection()?.removeAllRanges();
      return true;
    },
    [getModel, replica],
  );

  const selectAll = useCallback(
    (row?: TreeRow) => {
      const model = getModel();
      const key = row?.pathKey ?? resolveInnermostFocusedRowPathKey(paneRef.current) ?? focusedPathKeyRef.current;
      setSelection((cur) => selectAllInPane(cur, model, key));
      window.getSelection()?.removeAllRanges();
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
    [clearRowSelection, getModel, navigateVertical, paneRef, retainSelectionPaths, selectAll, selectSingle],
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
    (event: ClipboardEvent, focused?: TreeRow): boolean => {
      const allRows = getAllRows();
      return writeCopiedRows(
        event,
        replica,
        resolveTopLevelRows(pruneSelection(selectionRef.current, allRows), allRows),
        focused,
      );
    },
    [getAllRows, replica],
  );

  const onRowFocus = useCallback(
    (row: TreeRow) => {
      focusController.abortPending();
      setSelection((cur) => applyRowFocusSelection(cur, row.pathKey));
      focusedPathKeyRef.current = row.pathKey;
      activatePane();
    },
    [activatePane, focusController],
  );

  const onRowMouseDown = useCallback(
    (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => {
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
      const next = resolveRowClickSelection(
        replica,
        getModel(),
        selectionRef.current,
        focusedPathKeyRef.current,
        row.pathKey,
        { shift, toggle },
      );
      if (next !== undefined) {
        setSelection(next);
      }
      focusedPathKeyRef.current = row.pathKey;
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

  const getSelection = useCallback(() => selectionRef.current, []);
  const getFocusedPathKey = useCallback(
    () => resolveInnermostFocusedRowPathKey(paneRef.current) ?? focusedPathKeyRef.current,
    [paneRef],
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
          getSelection,
          setSelection: (next) => {
            selectionRef.current = next;
            setSelection(next);
          },
          getFocusedPathKey,
          setFocusedPathKey: (pathKey) => void (focusedPathKeyRef.current = pathKey),
          stepSelection,
          navigateVertical,
          buildRowsTarget,
          copyRows,
          focusPane,
          clearSelection: clearRowSelection,
        }),
      ),
    // prettier-ignore
    [buildRowsTarget, clearRowSelection, copyRows, focusPane, getFocusedPathKey, getModel, getSelection, host, navigateVertical, options.isTrashRoot, paneRoot, paneScopeId, replica, stepSelection],
  );

  return useMemo(
    () => ({
      paneScopeId,
      selection,
      syncView,
      unregisterView,
      reconcileSelection,
      activatePane,
      clearSelection: clearRowSelection,
      clearFocus,
      retainSelectionPaths,
      navigateVertical,
      stepSelection,
      buildRowsTarget,
      buildMenuTarget,
      copyRows,
      onRowFocus,
      onRowMouseDown,
      onContextMenuOpenChange,
      onViewRootMouseDown,
    }),
    // prettier-ignore
    [activatePane, buildMenuTarget, buildRowsTarget, clearFocus, clearRowSelection, copyRows, navigateVertical, onContextMenuOpenChange, onRowFocus, onRowMouseDown, onViewRootMouseDown, paneScopeId, reconcileSelection, retainSelectionPaths, selection, stepSelection, syncView, unregisterView],
  );
}

export type PaneSelectionController = ReturnType<typeof usePaneSelection>;
