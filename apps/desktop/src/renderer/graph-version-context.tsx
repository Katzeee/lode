// Purpose: Isolates the monotonically-increasing graph version from NodeTreePaneContext so body-only edits skip unchanged OutlineRows.

import { createContext, useContext } from "react";
import type { GraphVersion } from "./workspace-sessions.ts";

const DEFAULT_GRAPH_VERSION: GraphVersion = { revision: 0, structural: 0, changedIds: new Set() };

export const GraphVersionContext = createContext<GraphVersion>(DEFAULT_GRAPH_VERSION);

export function useGraphVersion(): GraphVersion {
  return useContext(GraphVersionContext);
}
