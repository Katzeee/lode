// Purpose: Builds DOM-free `#` supertag completion options with in-flight previous-result retention.

import {
  compareNodeId,
  scoreTagSearchEntry,
  type NodeAddress,
  type NodeId,
  type SearchEntry,
  type Workspace,
} from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import { supertagPickerVisual, type NodePickerSuggestionItem } from "./node-picker-data.ts";
import { plainText } from "./workspace-helpers.ts";

export type TagOption = NodePickerSuggestionItem &
  (Readonly<{ kind: "existing"; node: NodeId }> | Readonly<{ kind: "create"; name: string }>);

/**
 * Builds ordered `#` supertag options, retaining matching entries from `previousEntries` while the
 * next daemon query is debouncing or in flight so the popup never flashes back to empty `"Searching…"`.
 */
export function buildTagOptions(
  replica: Workspace,
  host: NodeAddress,
  query: string,
  result: SearchResult | undefined,
  formatCreate: (name: string) => string,
  previousEntries?: readonly SearchEntry[],
  createLeading?: TagOption["leading"],
): TagOption[] {
  const trimmed = query.trim();
  const normalized = trimmed.toLowerCase();
  let entries: SearchEntry[] = [];
  let canCreate = false;
  if (result?.status === "ready" && result.kind === "tags") {
    entries = result.entries;
    canCreate = result.canCreate;
  } else if (result?.status === "unavailable") {
    const suggested = replica.readLocalTextTagSuggestions(host, query, 20);
    entries = suggested.entries;
    canCreate = suggested.canCreate && trimmed !== "";
  } else if (previousEntries !== undefined && previousEntries.length > 0) {
    const filtered =
      trimmed === ""
        ? previousEntries
        : previousEntries
            .map((entry) => ({ entry, hit: scoreTagSearchEntry(trimmed, entry) }))
            .filter((item): item is { entry: SearchEntry; hit: NonNullable<typeof item.hit> } => item.hit !== undefined)
            .sort(
              (left, right) =>
                right.hit.tier - left.hit.tier ||
                right.hit.score - left.hit.score ||
                compareNodeId(left.entry.node, right.entry.node),
            )
            .map((item) => item.entry);
    const retained = replica.readTextTagSuggestions(host, filtered, 20);
    entries = retained.entries;
    canCreate = retained.canCreate && trimmed !== "";
  } else if (trimmed !== "") {
    canCreate = replica.canTagFromText(host);
  }
  const options: TagOption[] = entries.map((entry) => ({
    id: entry.node,
    label: entry.name,
    nodeVisual: supertagPickerVisual(entry.name, entry.node),
    kind: "existing",
    node: entry.node,
  }));
  const existingNames = new Set([
    ...entries.map((entry) => entry.name.trim().toLowerCase()),
    ...replica.readNodeHeader(host).tags.map((tag) => plainText(tag.name).trim().toLowerCase()),
  ]);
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
