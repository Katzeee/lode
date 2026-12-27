// Purpose: Builds DOM-free `@` / `[[` mention suggestions, unified query readiness, default active IDs, and keyboard/pointer routing.

import type { InlineMentionChoice, NodeId } from "@lode/core/client";
import type { EditorMentionSuggestionsData, EditorPickerNodeData } from "@lode/daemon/editor-contract";
import type { SearchResult } from "@lode/daemon/protocol";
import type { SuggestionKeyBinding, SuggestionKeyboardEvent, SuggestionModifiers } from "@cairn/ui";
import type { Translator } from "../i18n/types.ts";
import {
  buildNodePickerItem,
  filterAndRankNodePickerItems,
  type NodePickerSuggestionItem,
} from "./node-picker-data.ts";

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
 * Single source of truth for whether a non-empty mention query's candidate list is still incomplete
 * (Daemon search or suggestion enrichment in flight / rebuilding).
 */
export function isMentionQueryPending(
  query: string,
  result: SearchResult | undefined,
  suggestions: EditorMentionSuggestionsData | undefined,
): boolean {
  if (query.trim() === "") {
    return false;
  }
  return result === undefined || result.status === "rebuilding" || result.status === "notCaughtUp"
    ? true
    : suggestions === undefined;
}

function toMentionOption(entry: EditorPickerNodeData, t: Translator): MentionOption | undefined {
  if (typeof entry.node !== "string") {
    return undefined;
  }
  return {
    ...buildNodePickerItem(entry, t, { showPath: true, showFieldMeta: true }),
    kind: "existing",
    node: entry.node,
  };
}

/**
 * Builds ordered `@` / `[[` mention suggestions and the default highlighted item ID:
 * - Empty query: per-workspace MRU recents (no Create row), defaulting to the first recent node.
 * - Non-empty query: Create row first, followed by ranked existing matches, defaulting to the first
 *   existing match when present.
 */
export function buildMentionOptions(
  query: string,
  suggestions: EditorMentionSuggestionsData | undefined,
  t: Translator,
  createLeading?: MentionOption["leading"],
  previousItems?: readonly EditorPickerNodeData[],
): Readonly<{ items: MentionOption[]; defaultActiveId: string | null }> {
  const trimmed = query.trim();
  if (trimmed === "") {
    const items = (suggestions?.items ?? [])
      .map((entry) => toMentionOption(entry, t))
      .filter((item): item is MentionOption => item !== undefined);
    return { items, defaultActiveId: items[0]?.id ?? null };
  }

  let existing: MentionOption[];
  const canCreate = suggestions?.canCreate ?? true;
  if (suggestions !== undefined) {
    existing = suggestions.items
      .map((entry) => toMentionOption(entry, t))
      .filter((item): item is MentionOption => item !== undefined);
  } else if (previousItems !== undefined && previousItems.length > 0) {
    const prevOptions = previousItems
      .map((entry) => toMentionOption(entry, t))
      .filter((item): item is MentionOption => item !== undefined);
    existing = filterAndRankNodePickerItems(prevOptions, trimmed).slice(0, MENTION_LIMIT);
  } else {
    existing = [];
  }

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

export type MentionKeyContext = Readonly<{
  items: readonly MentionOption[];
  /** Explicit user selection from `useSuggestionList` (`null` while only the provisional default is active). */
  selectedId: string | null;
  loading: boolean;
  /** True while a consumed plain `Enter`/`Tab` is awaiting authoritative resolution within this session. */
  pendingAccept?: boolean;
  onAcceptChoice: (choice: InlineMentionChoice, forceInline: boolean) => void;
  onAcceptFreshDefault: (forceInline: boolean) => void;
  onDismiss: () => void;
  forwardToController: (event: SuggestionKeyboardEvent) => boolean;
}>;

/**
 * Routes keyboard input for the mention popup:
 * - Empty list lets `Enter`/`Tab` fall back to the editor while `Escape` dismisses.
 * - `Ctrl/Cmd+Enter` and `Ctrl/Cmd+Tab` jump directly to the Create row on keyboard only (never on click).
 * - Plain/Shift `Enter`/`Tab` while candidates are still pending (`loading === true`) resolves
 *   authoritatively ONLY when the user has not explicitly selected an item (`selectedId === null`).
 */
export function handleMentionKeyDown(event: SuggestionKeyboardEvent, ctx: MentionKeyContext): boolean {
  if (ctx.pendingAccept === true) {
    if (event.key === "Escape" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      ctx.onDismiss();
    }
    return true;
  }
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
