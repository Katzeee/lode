// Purpose: Reads initial disclosure overrides for the workspace selected by the development seed launcher.

import type { DocId } from "@lode/core/client";

export function seedExpandedOverrides(workspace: DocId): ReadonlyMap<string, boolean> {
  if (import.meta.env.DEV) {
    const params = new URLSearchParams(window.location.search);
    if (params.get("seed-workspace") === workspace) {
      return new Map(params.getAll("seed-expand").map((key) => [key, true]));
    }
  }
  return new Map();
}
