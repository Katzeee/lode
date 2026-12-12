// Purpose: Provides React ancestry context telling nested views which host row and slot they occupy inside their Pane.

import { createContext, useContext, type ReactNode } from "react";
import type { PaneViewSlot } from "./pane-navigation.ts";

export type PaneViewParentInfo = Readonly<{
  hostRowPathKey: string;
  slot: PaneViewSlot;
}>;

const PaneViewParentContext = createContext<PaneViewParentInfo | undefined>(undefined);

export function PaneViewParentProvider({
  value,
  children,
}: Readonly<{ value: PaneViewParentInfo; children: ReactNode }>) {
  return <PaneViewParentContext.Provider value={value}>{children}</PaneViewParentContext.Provider>;
}

export function usePaneViewParent(): PaneViewParentInfo | undefined {
  return useContext(PaneViewParentContext);
}
