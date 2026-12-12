// Purpose: Provides React focus-scope ancestry context and Pane FocusScope registration for sibling view vertical crossings.

import { createContext, useCallback, useContext, useEffect, useId, useRef, type ReactNode } from "react";
import type { FocusScopeRegistry } from "@cairn/input";
import type { SurfaceScopeData } from "./command-host-types.ts";

export type ScopeParentInfo = Readonly<{
  scopeId: string;
  /** Host row pathKey when nested inside a parent row (horizontal FieldValueControl, expanded child view, or table cell). */
  hostRowPathKey?: string;
  /** Logical horizontal slot inside the host row ("primary", "value", or `cell:${fieldId}`). */
  slot?: string;
}>;

export type PaneChildViewEntry = Readonly<{
  scopeId: string;
  getElement: () => HTMLElement | null;
  focusEdge: (edge: "first" | "last") => boolean;
}>;

const FocusScopeParentContext = createContext<ScopeParentInfo | undefined>(undefined);

export function FocusScopeParentProvider({
  value,
  children,
}: Readonly<{ value: ScopeParentInfo; children: ReactNode }>) {
  return <FocusScopeParentContext.Provider value={value}>{children}</FocusScopeParentContext.Provider>;
}

export function useParentScope(): ScopeParentInfo | undefined {
  return useContext(FocusScopeParentContext);
}

/** Registers a Pane FocusScope that hands vertical boundary crossings across vertically stacked sibling views. */
export function usePaneScope(scopeRegistry: FocusScopeRegistry<SurfaceScopeData>) {
  const paneScopeId = useId();
  const paneViewsRef = useRef<Map<string, PaneChildViewEntry>>(new Map());

  const registerPaneView = useCallback((entry: PaneChildViewEntry) => {
    paneViewsRef.current.set(entry.scopeId, entry);
    return () => {
      if (paneViewsRef.current.get(entry.scopeId) === entry) {
        paneViewsRef.current.delete(entry.scopeId);
      }
    };
  }, []);

  useEffect(
    () =>
      scopeRegistry.register({
        id: paneScopeId,
        onChildNavigate: (direction, childScopeId) => {
          if (direction !== "up" && direction !== "down") {
            return false;
          }
          const ordered = [...paneViewsRef.current.values()].sort((a, b) => {
            const elA = a.getElement();
            const elB = b.getElement();
            if (elA === null || elB === null || elA === elB) {
              return 0;
            }
            const pos = elA.compareDocumentPosition(elB);
            if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
              return -1;
            }
            return (pos & Node.DOCUMENT_POSITION_PRECEDING) !== 0 ? 1 : 0;
          });
          const index = ordered.findIndex((entry) => entry.scopeId === childScopeId);
          if (index < 0) {
            return false;
          }
          const step = direction === "down" ? 1 : -1;
          for (let i = index + step; i >= 0 && i < ordered.length; i += step) {
            if (ordered[i]!.focusEdge(direction === "down" ? "first" : "last")) {
              return true;
            }
          }
          return false;
        },
      }),
    [paneScopeId, scopeRegistry],
  );

  return { paneScopeId, registerPaneView };
}
