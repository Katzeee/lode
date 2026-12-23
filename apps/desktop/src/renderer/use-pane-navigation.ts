// Purpose: Provides Pane-scoped navigation, selection stepping, select-all, and row-copy callbacks bound to a live PaneSiteRegistry.

import { useCallback, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import type { Workspace } from "@lode/core";
import type { LineRange } from "./line-editor.tsx";
import type { OutlineSelection } from "./outline-selection.ts";
import { resolveInnermostFocusedRowPathKey } from "./pane-focus-scope.ts";
import {
  buildPaneNavRuntime,
  copySelectedPaneRows,
  runPaneHorizontalNavigation,
  runPaneTabNavigation,
  runPaneVerticalNavigation,
  selectAllRowsInPane,
  stepPaneSelectionWithCaret,
  type PaneSiteRegistry,
} from "./pane-navigation-actions.ts";
import type { PaneNavLane } from "./pane-navigation.ts";
import type { PaneSelectionOptions } from "./pane-rows-target.ts";
import type { TreeRow } from "./workspace-helpers.ts";

export function usePaneNavigation(
  args: Readonly<{
    replica: Workspace;
    paneRef: RefObject<HTMLDivElement | null>;
    registry: PaneSiteRegistry;
    optionsRef: MutableRefObject<PaneSelectionOptions>;
    selectionRef: MutableRefObject<OutlineSelection>;
    focusedPathKeyRef: MutableRefObject<string | undefined>;
    navLaneRef: MutableRefObject<PaneNavLane | undefined>;
    sideRowRef: MutableRefObject<string | undefined>;
    setFocusedPathKey: (pathKey: string | undefined) => void;
    setSelection: Dispatch<SetStateAction<OutlineSelection>>;
    clearRowSelection: () => void;
  }>,
) {
  const {
    replica,
    paneRef,
    registry,
    optionsRef,
    selectionRef,
    focusedPathKeyRef,
    navLaneRef,
    sideRowRef,
    setFocusedPathKey,
    setSelection,
    clearRowSelection,
  } = args;

  const resetNavMemory = useCallback(() => {
    navLaneRef.current = undefined;
    optionsRef.current.resetGoal();
  }, [navLaneRef, optionsRef]);

  const navRuntime = useCallback(
    () =>
      buildPaneNavRuntime({
        options: optionsRef.current,
        model: registry.getModel(),
        selection: selectionRef.current,
        getNavLane: () => navLaneRef.current,
        setNavLane: (lane) => void (navLaneRef.current = lane),
        getSideRow: () => sideRowRef.current,
        setFocusedPathKey,
        clearSelection: clearRowSelection,
      }),
    [clearRowSelection, navLaneRef, optionsRef, registry, selectionRef, setFocusedPathKey, sideRowRef],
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
      const stepped = stepPaneSelectionWithCaret(
        replica,
        registry.getModel(),
        selectionRef.current,
        fallbackPathKey,
        direction,
      );
      if (stepped.next !== undefined) {
        setSelection(stepped.next);
        if (stepped.focusKey !== undefined) {
          focusedPathKeyRef.current = stepped.focusKey;
        }
      }
      return true;
    },
    [focusedPathKeyRef, registry, replica, selectionRef, setSelection],
  );

  const selectAll = useCallback(
    (row?: TreeRow) => {
      const key = row?.pathKey ?? resolveInnermostFocusedRowPathKey(paneRef.current) ?? focusedPathKeyRef.current;
      setSelection((cur) => selectAllRowsInPane(cur, registry.getModel(), key));
    },
    [focusedPathKeyRef, paneRef, registry, setSelection],
  );

  const copyRows = useCallback(
    (event: ClipboardEvent, focused?: TreeRow): boolean =>
      copySelectedPaneRows(replica, registry.getModel(), selectionRef.current, event, focused),
    [registry, replica, selectionRef],
  );

  return { resetNavMemory, navigateVertical, navigateHorizontal, navigateTab, stepSelection, selectAll, copyRows };
}
