// Purpose: Provides the single window-level selection formatting toolbar context, one-shot pointer reveal, and overlay mount.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { SelectionToolbar } from "./selection-toolbar.tsx";
import {
  dismissSelectionToolbarModel,
  EMPTY_SELECTION_TOOLBAR,
  revealPendingSelectionToolbar,
  updateSelectionToolbarModel,
  type SelectionToolbarModality,
  type SelectionToolbarModel,
  type SelectionToolbarSession,
} from "./selection-toolbar-state.ts";

export type SelectionToolbarController = Readonly<{
  report: (session: SelectionToolbarSession | undefined, modality: SelectionToolbarModality) => void;
  dismiss: (editorId?: symbol) => void;
}>;

const SelectionToolbarContext = createContext<SelectionToolbarController | undefined>(undefined);

type SelectionToolbarProviderProps = Readonly<{
  activeWorkspace: EditorWorkspace | undefined;
  closing: boolean;
  children: ReactNode;
}>;

export function SelectionToolbarProvider({ activeWorkspace, closing, children }: SelectionToolbarProviderProps) {
  const [model, setModel] = useState<SelectionToolbarModel>(EMPTY_SELECTION_TOOLBAR);

  useEffect(() => {
    setModel(EMPTY_SELECTION_TOOLBAR);
  }, [activeWorkspace, closing]);

  const hasPending = model.pending !== undefined;
  useEffect(() => {
    if (!hasPending) {
      return;
    }
    const controller = new AbortController();
    document.addEventListener(
      "mousemove",
      () => {
        setModel((current) => revealPendingSelectionToolbar(current));
      },
      { once: true, signal: controller.signal },
    );
    return () => controller.abort();
  }, [hasPending]);

  const report = useCallback((session: SelectionToolbarSession | undefined, modality: SelectionToolbarModality) => {
    setModel((current) => updateSelectionToolbarModel(current, session, modality));
  }, []);

  const dismiss = useCallback((editorId?: symbol) => {
    setModel((current) => dismissSelectionToolbarModel(current, editorId));
  }, []);

  const controller = useMemo<SelectionToolbarController>(() => ({ report, dismiss }), [report, dismiss]);

  return (
    <SelectionToolbarContext.Provider value={controller}>
      {children}
      <SelectionToolbar onDismiss={dismiss} session={model.visible} />
    </SelectionToolbarContext.Provider>
  );
}

export function useOptionalSelectionToolbar(): SelectionToolbarController | undefined {
  return useContext(SelectionToolbarContext);
}
