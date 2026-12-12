// Purpose: Builds DOM-free `@` / `[[` mention suggestions, default active IDs, and keyboard/pointer acceptance routing.

import type { InlineMentionChoice, NodeAddress, NodeId, SearchEntry, Workspace } from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import type { SuggestionKeyBinding, SuggestionKeyboardEvent, SuggestionModifiers } from "@cairn/ui";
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
 *   existing match when present. While a refined daemon query is in-flight, previous ready matches
 *   are re-filtered synchronously through Core so still-matching candidates stay highlighted.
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
  previousEntries?: readonly SearchEntry[],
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
  } else if (previousEntries !== undefined && previousEntries.length > 0) {
    const retained = replica.readInlineMentionSuggestions(host, query, previousEntries, MENTION_LIMIT, parent);
    entries = retained.entries;
    canCreate = retained.canCreate;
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

/** Converts a directly accepted/clicked option into a Core choice; only `Shift` forces inline insertion. */
export function resolveMentionItemChoice(
  item: MentionOption,
  modifiers: SuggestionModifiers,
): Readonly<{ choice: InlineMentionChoice; forceInline: boolean }> {
  const choice: InlineMentionChoice =
    item.kind === "existing" ? { kind: "existing", node: item.node } : { kind: "create", name: item.name };
  return { choice, forceInline: modifiers.shiftKey };
}

/** Resolves the authoritative default mention choice synchronously against the local replica while daemon results are still in-flight. */
export function resolveFreshDefaultMentionChoice(
  replica: Workspace,
  host: NodeAddress,
  parent: NodeAddress | undefined,
  query: string,
): InlineMentionChoice | undefined {
  const trimmed = query.trim();
  if (trimmed === "") {
    return undefined;
  }
  const fresh = replica.readLocalInlineMentionSuggestions(host, query, MENTION_LIMIT, parent);
  const first = fresh.entries[0];
  if (first !== undefined) {
    return { kind: "existing", node: first.node };
  }
  return fresh.canCreate ? { kind: "create", name: trimmed } : undefined;
}

export type MentionKeyContext = Readonly<{
  items: readonly MentionOption[];
  /** Explicit user selection from `useSuggestionList` (`null` while only the provisional default is active). */
  selectedId: string | null;
  loading: boolean;
  onAcceptChoice: (choice: InlineMentionChoice, forceInline: boolean) => void;
  onAcceptFreshDefault: (forceInline: boolean) => void;
  onDismiss: () => void;
  forwardToController: (event: SuggestionKeyboardEvent) => boolean;
}>;

/**
 * Routes keyboard input for the mention popup:
 * - Empty list lets `Enter`/`Tab` fall back to the editor while `Escape` dismisses.
 * - `Ctrl/Cmd+Enter` and `Ctrl/Cmd+Tab` jump directly to the Create row on keyboard only (never on click).
 * - Plain/Shift `Enter`/`Tab` while a query is in-flight resolves synchronously against the local
 *   replica ONLY when the user has not explicitly selected an item (`selectedId === null`).
 */
export function handleMentionKeyDown(event: SuggestionKeyboardEvent, ctx: MentionKeyContext): boolean {
  if (event.isComposing) {
    return false;
  }
  if (ctx.items.length === 0) {
    if (event.key === "Escape" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      ctx.onDismiss();
      return true;
    }
    return false;
  }
  if ((event.key === "Enter" || event.key === "Tab") && !event.altKey) {
    if (event.ctrlKey || event.metaKey) {
      const createItem = ctx.items.find(
        (candidate): candidate is Extract<MentionOption, { kind: "create" }> => candidate.kind === "create",
      );
      if (createItem !== undefined) {
        ctx.onAcceptChoice({ kind: "create", name: createItem.name }, event.shiftKey);
        return true;
      }
    } else if (ctx.loading && ctx.selectedId === null) {
      ctx.onAcceptFreshDefault(event.shiftKey);
      return true;
    }
  }
  return ctx.forwardToController(event);
}
