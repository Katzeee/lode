// Purpose: Manages outline selection state, Shift/Cmd click selection, Shift+Arrow stepping, and cross-row drag selection without re-rendering on single-row focus moves.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import type { FocusController } from "./focus-controller.ts";
import {
  EMPTY_SELECTION,
  hasSelection,
  intersectingRowPathKeys,
  pruneSelection,
  resolveSelectedRows,
  resolveTopLevelRows,
  selectAllVisibleRows,
  selectPathRange,
  selectSinglePath,
  shouldClearSelectionOnFocusTarget,
  stepShiftSelection,
  toggleSelectedPath,
  type OutlineSelection,
  type RowVerticalBounds,
} from "./outline-selection.ts";
import type { TreeRow } from "./workspace-helpers.ts";

type Options = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  visible: readonly TreeRow[];
  visibleIndex: ReadonlyMap<string, number>;
  rootRef: RefObject<HTMLDivElement | null>;
  focusController: FocusController;
  onActivateSurface: () => void;
}>;

export function useOutlineSelection({
  replica,
  root,
  visible,
  visibleIndex,
  rootRef,
  focusController,
  onActivateSurface,
}: Options) {
  const [rawSelection, setRawSelection] = useState<OutlineSelection>(EMPTY_SELECTION);
  const focusedPathKeyRef = useRef<string | undefined>(undefined);
  const pendingRetainPaths = useRef<readonly string[] | undefined>(undefined);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const visibleIndexRef = useRef(visibleIndex);
  visibleIndexRef.current = visibleIndex;

  useEffect(() => {
    setRawSelection(EMPTY_SELECTION);
    focusedPathKeyRef.current = undefined;
  }, [replica, root]);

  useEffect(() => {
    const retained = pendingRetainPaths.current;
    if (retained === undefined) {
      return;
    }
    pendingRetainPaths.current = undefined;
    const retainedSet = new Set(retained);
    const matched = visible.filter((row) => retainedSet.has(row.pathKey));
    if (matched.length > 0) {
      setRawSelection({
        paths: new Set(matched.map((row) => row.pathKey)),
        anchorKey: matched[0]!.pathKey,
        focusKey: matched.at(-1)!.pathKey,
        direction: "forward",
      });
      focusedPathKeyRef.current = matched.at(-1)!.pathKey;
    }
  }, [visible]);

  const selection = useMemo(() => pruneSelection(rawSelection, visible), [rawSelection, visible]);
  const selectedRows = useMemo(() => resolveSelectedRows(selection, visible), [selection, visible]);
  const selectedTopLevel = useMemo(() => resolveTopLevelRows(selection, visible), [selection, visible]);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const selectionActive = hasSelection(selection);

  // Single selection-lifetime boundary: while rows are selected, focusing any non-overlay element
  // outside an explicitly selected row's own textbox exits row selection (matching reference behavior
  // without coupling individual controls like hidden-field toggles, checkboxes, or chips to selection).
  useEffect(() => {
    if (!selectionActive) {
      return;
    }
    const onDocumentFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target === document.body || target === document.documentElement) {
        return;
      }
      const container = rootRef.current;
      const inOverlay = target.closest('[role="dialog"], [role="menu"], [role="listbox"]') !== null;
      const textbox = target.closest<HTMLElement>('[role="textbox"]');
      const rowEl =
        textbox !== null && container !== null && container.contains(textbox)
          ? textbox.closest<HTMLElement>("[data-outline-row]")
          : null;
      const isOwnRowTextbox = rowEl !== null && container !== null && container.contains(rowEl);
      if (
        shouldClearSelectionOnFocusTarget(selectionRef.current, {
          inOverlay,
          isOwnRowTextbox,
          rowPathKey: isOwnRowTextbox ? rowEl.dataset.outlineRow : undefined,
        })
      ) {
        setRawSelection(EMPTY_SELECTION);
      }
    };
    document.addEventListener("focusin", onDocumentFocusIn);
    return () => document.removeEventListener("focusin", onDocumentFocusIn);
  }, [rootRef, selectionActive]);

  const getFocusedPathKey = useCallback(() => focusedPathKeyRef.current, []);
  const clearSelection = useCallback(() => setRawSelection(EMPTY_SELECTION), []);
  const clearFocus = useCallback(() => {
    focusedPathKeyRef.current = undefined;
  }, []);
  const selectSingle = useCallback((pathKey: string) => {
    setRawSelection(selectSinglePath(pathKey));
    focusedPathKeyRef.current = pathKey;
  }, []);
  const retainSelectionPaths = useCallback((paths: readonly string[]) => {
    pendingRetainPaths.current = paths;
  }, []);

  const stepSelection = useCallback((row: TreeRow, direction: "up" | "down") => {
    const rows = visibleRef.current;
    setRawSelection((current) => {
      const next = stepShiftSelection(pruneSelection(current, rows), rows, row.pathKey, direction);
      if (next.focusKey !== undefined) {
        focusedPathKeyRef.current = next.focusKey;
      }
      return next;
    });
    window.getSelection()?.removeAllRanges();
  }, []);

  const stepSelectionFromActive = useCallback(
    (direction: "up" | "down"): boolean => {
      if (!hasSelection(selection) || selectedTopLevel.length === 0) {
        return false;
      }
      stepSelection(selectedTopLevel[0]!, direction);
      return true;
    },
    [selectedTopLevel, selection, stepSelection],
  );

  const selectAll = useCallback((row?: TreeRow) => {
    const rows = visibleRef.current;
    setRawSelection((current) =>
      selectAllVisibleRows(pruneSelection(current, rows), rows, row?.pathKey ?? focusedPathKeyRef.current),
    );
    window.getSelection()?.removeAllRanges();
  }, []);

  const onRowFocus = useCallback(
    (row: TreeRow) => {
      focusController.abortPending();
      if (hasSelection(selectionRef.current) && !selectionRef.current.paths.has(row.pathKey)) {
        setRawSelection(EMPTY_SELECTION);
      }
      focusedPathKeyRef.current = row.pathKey;
      onActivateSurface();
    },
    [focusController, onActivateSurface],
  );

  const blurActiveElement = () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  };

  const onRowMouseDown = useCallback(
    (row: TreeRow, event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return;
      }
      focusController.abortPending();
      onActivateSurface();
      const current = selectionRef.current;
      const rows = visibleRef.current;
      if (event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        blurActiveElement();
        const anchor = current.anchorKey ?? focusedPathKeyRef.current ?? row.pathKey;
        setRawSelection(selectPathRange(rows, anchor, row.pathKey));
        focusedPathKeyRef.current = row.pathKey;
        window.getSelection()?.removeAllRanges();
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        event.stopPropagation();
        blurActiveElement();
        setRawSelection((existing) => toggleSelectedPath(pruneSelection(existing, rows), row.pathKey));
        focusedPathKeyRef.current = row.pathKey;
        window.getSelection()?.removeAllRanges();
        return;
      }
      if (hasSelection(current)) {
        setRawSelection(EMPTY_SELECTION);
      }
      focusedPathKeyRef.current = row.pathKey;
    },
    [focusController, onActivateSurface],
  );

  const onRootMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      event.stopPropagation();
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("button, input, textarea, [role='checkbox']") !== null) {
        return;
      }
      const container = rootRef.current;
      if (container === null) {
        return;
      }
      const startedInTextbox = target?.closest('[role="textbox"]') !== null;
      const startRowKey = target?.closest<HTMLElement>("[data-outline-row]")?.dataset.outlineRow;
      const startY = event.clientY;
      let dragActive = false;

      const collectRowBounds = (): RowVerticalBounds[] => {
        const bounds: RowVerticalBounds[] = [];
        for (const el of container.querySelectorAll<HTMLElement>("[data-outline-row]")) {
          const pathKey = el.dataset.outlineRow;
          if (pathKey !== undefined && visibleIndexRef.current.has(pathKey)) {
            const rect = el.getBoundingClientRect();
            bounds.push({ pathKey, top: rect.top, bottom: rect.bottom });
          }
        }
        return bounds;
      };

      const onMouseMove = (moveEvent: MouseEvent) => {
        if (!dragActive && Math.abs(moveEvent.clientY - startY) < 4) {
          return;
        }
        const hits = intersectingRowPathKeys(
          collectRowBounds(),
          Math.min(startY, moveEvent.clientY),
          Math.max(startY, moveEvent.clientY),
        );
        if (!dragActive) {
          const crossedMultiple =
            hits.length > 1 || (hits.length === 1 && startRowKey !== undefined && hits[0] !== startRowKey);
          if ((startedInTextbox && !crossedMultiple) || hits.length === 0) {
            return;
          }
          dragActive = true;
          blurActiveElement();
          onActivateSurface();
          window.getSelection()?.removeAllRanges();
        }
        if (hits.length > 0) {
          const direction = moveEvent.clientY >= startY ? "forward" : "backward";
          setRawSelection({
            paths: new Set(hits),
            anchorKey: direction === "forward" ? hits[0] : hits.at(-1),
            focusKey: direction === "forward" ? hits.at(-1) : hits[0],
            direction,
          });
          window.getSelection()?.removeAllRanges();
        }
      };

      const cleanup = () => {
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", cleanup);
        document.removeEventListener("keydown", onDragKeyDown, true);
      };
      const onDragKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          setRawSelection(EMPTY_SELECTION);
          cleanup();
        }
      };

      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", cleanup);
      document.addEventListener("keydown", onDragKeyDown, true);
    },
    [onActivateSurface, rootRef],
  );

  return {
    selection,
    selectedRows,
    selectedTopLevel,
    getFocusedPathKey,
    clearSelection,
    clearFocus,
    selectSingle,
    retainSelectionPaths,
    stepSelection,
    stepSelectionFromActive,
    selectAll,
    onRowFocus,
    onRowMouseDown,
    onRootMouseDown,
  };
}
