// Purpose: Reads initial disclosure overrides for the workspace selected by the development seed launcher.

import type { DocId } from "@lode/core";

export function seedExpandedOverrides(workspace: DocId): ReadonlyMap<string, boolean> {
  if (import.meta.env.DEV) {
    const params = new URLSearchParams(window.location.search);
    if (params.get("seed-workspace") === workspace) {
      return new Map(params.getAll("seed-collapse").map((key) => [key, false]));
    }
  }
  return new Map();
}
