// Purpose: Builds DOM-free `@` / `[[` mention suggestions, default active IDs, and modifier-aware acceptance decisions.

import type { InlineMentionChoice, NodeAddress, NodeId, SearchEntry, Workspace } from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import type { SuggestionKeyBinding, SuggestionModifiers } from "@cairn/ui";
import type { Translator } from "../i18n/types.ts";
import { buildNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-data.ts";

export type MentionOption = NodePickerSuggestionItem &
  (Readonly<{ kind: "existing"; node: NodeId }> | Readonly<{ kind: "create"; name: string }>);

export const MENTION_CREATE_ID = "__create__";
export const MENTION_LIMIT = 30;

export const MENTION_KEY_BINDINGS: readonly SuggestionKeyBinding[] = [
  { key: "Enter", shift: true, action: "accept" },
  { key: "Tab", shift: true, action: "accept" },
  { key: "Enter", control: true, action: "accept" },
  { key: "Enter", meta: true, action: "accept" },
  { key: "Enter", control: true, shift: true, action: "accept" },
  { key: "Enter", meta: true, shift: true, action: "accept" },
  { key: "Tab", control: true, action: "accept" },
  { key: "Tab", meta: true, action: "accept" },
  { key: "Tab", control: true, shift: true, action: "accept" },
  { key: "Tab", meta: true, shift: true, action: "accept" },
];

/**
 * Builds ordered `@` / `[[` mention suggestions and the default highlighted item ID:
 * - Empty query: per-workspace MRU recents (no Create row), defaulting to the first recent node.
 * - Non-empty query: Create row first, followed by ranked existing matches, defaulting to the first
 *   existing match when present (matching the reference system's `selectedIndex = +(len > 1 && first is action)`).
 */
export function buildMentionOptions(
  replica: Workspace,
  host: NodeAddress,
  parent: NodeAddress | undefined,
  query: string,
  result: SearchResult | undefined,
  recentNodes: readonly NodeId[],
  t: Translator,
  createLeading?: MentionOption["leading"],
): Readonly<{ items: MentionOption[]; defaultActiveId: string | null }> {
  const trimmed = query.trim();
  if (trimmed === "") {
    const recents = replica.readRecentInlineMentionSuggestions(host, recentNodes, MENTION_LIMIT, parent);
    const items: MentionOption[] = recents.entries.map((entry) => ({
      ...buildNodePickerItem(replica, entry.node, t, { showPath: true, showFieldMeta: true }),
      kind: "existing",
      node: entry.node,
    }));
    return { items, defaultActiveId: items[0]?.id ?? null };
  }

  let entries: SearchEntry[] = [];
  let canCreate: boolean;
  if (result?.status === "ready" && result.kind === "mentions") {
    entries = result.entries.filter((entry) => replica.canMentionFromText(host, entry.node, parent));
    canCreate = result.canCreate;
  } else if (result?.status === "unavailable") {
    const local = replica.readLocalInlineMentionSuggestions(host, query, MENTION_LIMIT, parent);
    entries = local.entries;
    canCreate = local.canCreate;
  } else {
    canCreate = replica.canMentionFromText(host, undefined, parent);
  }

  const existing: MentionOption[] = entries.map((entry) => ({
    ...buildNodePickerItem(replica, entry.node, t, { showPath: true, showFieldMeta: true }),
    kind: "existing",
    node: entry.node,
  }));
  const createOption: MentionOption | undefined = canCreate
    ? {
        id: MENTION_CREATE_ID,
        label: t("mention.create", trimmed),
        leading: createLeading,
        kind: "create",
        name: trimmed,
      }
    : undefined;
  const items: MentionOption[] = createOption === undefined ? existing : [createOption, ...existing];
  const defaultActiveId = existing[0]?.id ?? createOption?.id ?? null;
  return { items, defaultActiveId };
}

/**
 * Resolves the accepted mention choice and inline-force flag from keyboard/pointer modifiers:
 * `Ctrl/Cmd+Enter` jumps directly to the Create row when available, and `Shift` forces inline insertion.
 */
export function resolveMentionAcceptance(
  items: readonly MentionOption[],
  activeItem: MentionOption,
  modifiers: SuggestionModifiers,
): Readonly<{ choice: InlineMentionChoice; forceInline: boolean }> {
  const createItem = items.find(
    (candidate): candidate is Extract<MentionOption, { kind: "create" }> => candidate.kind === "create",
  );
  const chosen = (modifiers.ctrlKey || modifiers.metaKey) && createItem !== undefined ? createItem : activeItem;
  const choice: InlineMentionChoice =
    chosen.kind === "existing" ? { kind: "existing", node: chosen.node } : { kind: "create", name: chosen.name };
  return { choice, forceInline: modifiers.shiftKey };
}
