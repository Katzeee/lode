// Purpose: Builds DOM-free `#` supertag completion options from daemon search results and tag suggestions with in-flight retention.

import { compareNodeId, type NodeId, type SearchEntry } from "@lode/core/client";
import { expandTextForSearch, scoreExpandedText } from "@lode/core/text-search";
import type { EditorTagSuggestionsData } from "@lode/daemon/editor-contract";
import type { SearchResult } from "@lode/daemon/protocol";
import { supertagPickerVisual, type NodePickerSuggestionItem } from "./node-picker-data.ts";

export type TagOption = NodePickerSuggestionItem &
  (Readonly<{ kind: "existing"; node: NodeId }> | Readonly<{ kind: "create"; name: string }>);

/**
 * Builds ordered `#` supertag options, retaining matching entries from `previousEntries` while the
 * next daemon query is debouncing or in flight so the popup never flashes back to empty `"Searching…"`.
 */
export function buildTagOptions(
  query: string,
  result: SearchResult | undefined,
  fallback: EditorTagSuggestionsData | undefined,
  formatCreate: (name: string) => string,
  previousEntries?: readonly SearchEntry[],
  createLeading?: TagOption["leading"],
): TagOption[] {
  const trimmed = query.trim();
  const normalized = trimmed.toLowerCase();
  const hostTagNames = new Set(fallback?.hostTagNames ?? []);
  let entries: readonly SearchEntry[] = [];
  let canCreate = false;
  if (result?.status === "ready" && result.kind === "tags") {
    entries = result.entries;
    canCreate = result.canCreate;
  } else if (result?.status === "unavailable" && fallback !== undefined) {
    entries = fallback.entries;
    canCreate = fallback.canCreate && trimmed !== "";
  } else if (previousEntries !== undefined && previousEntries.length > 0) {
    const filtered =
      trimmed === ""
        ? previousEntries
        : previousEntries
            .map((entry) => ({ entry, hit: scoreExpandedText(trimmed, expandTextForSearch(entry.name)) }))
            .filter((item): item is { entry: SearchEntry; hit: NonNullable<typeof item.hit> } => item.hit !== undefined)
            .sort(
              (left, right) =>
                right.hit.tier - left.hit.tier ||
                right.hit.score - left.hit.score ||
                compareNodeId(left.entry.node, right.entry.node),
            )
            .map((item) => item.entry);
    entries = filtered.filter((entry) => !hostTagNames.has(entry.name.trim().toLowerCase())).slice(0, 20);
    canCreate = (fallback?.canCreate ?? true) && trimmed !== "";
  } else if (trimmed !== "") {
    canCreate = fallback?.canCreate ?? true;
  }
  const options: TagOption[] = entries.map((entry) => ({
    id: entry.node,
    label: entry.name,
    nodeVisual: supertagPickerVisual(entry.name, entry.node),
    kind: "existing",
    node: entry.node,
  }));
  const existingNames = new Set([...entries.map((entry) => entry.name.trim().toLowerCase()), ...hostTagNames]);
  if (canCreate && trimmed !== "" && !existingNames.has(normalized)) {
    options.push({
      id: "__create__",
      label: formatCreate(trimmed),
      leading: createLeading,
      kind: "create",
      name: trimmed,
    });
  }
  return options;
}
