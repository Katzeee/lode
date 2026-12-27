// Purpose: Provides the inline `#` supertag completion popup and shared daemon tag query hooks.

import { useLayoutEffect, useMemo, useRef } from "react";
import { addressKey, type NodeAddress, type SearchEntry } from "@lode/core/client";
import type { EditorTagSuggestionsData } from "@lode/daemon/editor-contract";
import type { SearchResult } from "@lode/daemon/protocol";
import { Icon, SuggestionList, useSuggestionList, type SuggestionKeyboardEvent } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { useJapaneseReaderRevision } from "./japanese-reader.ts";
import { renderNodePickerItem } from "./node-picker-item.tsx";
import { buildTagOptions } from "./tag-picker-data.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import {
  positionInlinePopup,
  type InlineCompletionAccepted,
  type InlineCompletionSession,
} from "./use-inline-completion-host.ts";
import { useWorkspaceSearchQuery } from "./use-workspace-search-query.ts";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export { buildTagOptions, type TagOption } from "./tag-picker-data.ts";

export function useTagQuery(
  open: boolean,
  sessions: WorkspaceSessions,
  replica: EditorWorkspace,
  host: NodeAddress | undefined,
  query: string,
): {
  result: SearchResult | undefined;
  fallback: EditorTagSuggestionsData | undefined;
  previousEntries: readonly SearchEntry[] | undefined;
  loading: boolean;
} {
  const hostKey = host === undefined ? "" : addressKey(host);
  const scopeKey = `${replica.id}:${hostKey}`;
  const requestKey = `${scopeKey}:${query}`;
  const hostHeaderQuery = useMemo(
    () => (open && host !== undefined ? ({ kind: "nodeHeader", node: host } as const) : undefined),
    [open, hostKey],
  );
  const hostHeader = useEditorQuery(replica, hostHeaderQuery);
  const hostTagNames = useMemo(
    () => (hostHeader?.header.tags ?? []).map((tag) => plainText(tag.name).trim().toLowerCase()),
    [hostHeader],
  );

  const state = useWorkspaceSearchQuery<
    Readonly<{ result: SearchResult; fallback?: EditorTagSuggestionsData }>,
    readonly SearchEntry[]
  >({
    enabled: open && host !== undefined,
    scopeKey,
    requestKey,
    debounceMs: query === "" ? 0 : 40,
    retryMs: 150,
    run: async (signal) => {
      const result = await sessions.searchTags(replica.id, host!, query, signal);
      if (signal.aborted || result.status !== "unavailable") {
        return { result };
      }
      const fallback = await replica
        .query({ kind: "tagSuggestions", host: host!, query, limit: 20 })
        .catch(() => undefined);
      return { result, fallback };
    },
    isPending: ({ result }) => result.status === "rebuilding" || result.status === "notCaughtUp",
    extractReady: ({ result, fallback }) =>
      result.status === "ready" && result.kind === "tags" ? result.entries : fallback?.entries,
  });

  const fallback: EditorTagSuggestionsData | undefined =
    state.result?.fallback ?? (hostHeader !== undefined ? { entries: [], canCreate: true, hostTagNames } : undefined);

  return {
    result: state.result?.result,
    fallback,
    previousEntries: state.lastReady,
    loading: state.loading,
  };
}

type InlineTagPopupProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: EditorWorkspace;
  session: InlineCompletionSession;
  onAccepted: (result: InlineCompletionAccepted) => void;
  onDismiss: () => void;
  keyHandlerRef: { current: ((event: SuggestionKeyboardEvent) => boolean) | undefined };
}>;

export function InlineTagPopup({
  sessions,
  replica,
  session,
  onAccepted,
  onDismiss,
  keyHandlerRef,
}: InlineTagPopupProps) {
  const { t } = useI18n();
  useJapaneseReaderRevision();
  const panelRef = useRef<HTMLDivElement>(null);
  const query = session.trigger.query;
  const { result, fallback, previousEntries, loading } = useTagQuery(true, sessions, replica, session.host, query);
  const items = buildTagOptions(
    query,
    result,
    fallback,
    (name) => t("tag.create", name),
    previousEntries,
    <Icon glyph={Plus} size="xs" />,
  );

  const controller = useSuggestionList({
    items,
    sessionKey: `${addressKey(session.host)}:${String(session.trigger.start)}`,
    onAccept: (item) => {
      const choice = item.kind === "existing" ? item.node : { create: item.name };
      void replica
        .dispatch({
          kind: "tagFromText",
          host: session.host,
          range: { start: session.trigger.start, end: session.trigger.end },
          expectedText: `${session.trigger.prefix}${session.trigger.query}`,
          tag: choice,
          parent: session.parent,
          hostKey: session.hostKey,
        })
        .then((applied) => {
          if (applied?.tag !== undefined) {
            onAccepted({
              host: session.host,
              caret: session.trigger.start,
              resolvedHost: applied.resolvedHost,
            });
          } else {
            onDismiss();
          }
        })
        .catch(() => {
          onDismiss();
        });
    },
    onDismiss,
  });

  const latestKeyHandler = useRef(controller.handleKeyDown);
  latestKeyHandler.current = controller.handleKeyDown;
  useLayoutEffect(() => {
    const forward = (event: SuggestionKeyboardEvent) => latestKeyHandler.current(event);
    keyHandlerRef.current = forward;
    return () => {
      if (keyHandlerRef.current === forward) {
        keyHandlerRef.current = undefined;
      }
    };
  }, [keyHandlerRef]);

  useLayoutEffect(() => {
    if (panelRef.current !== null) {
      positionInlinePopup(panelRef.current, session.anchor);
    }
  }, [session, items.length]);

  const emptyLabel = loading
    ? t("tag.loading")
    : result?.status === "unavailable"
      ? t("tag.unavailable")
      : t("tag.empty");
  return (
    <SuggestionList
      controller={controller}
      emptyLabel={emptyLabel}
      heading={t("tag.pickerHeading")}
      items={items}
      label={t("tag.pickerLabel")}
      panelRef={panelRef}
      renderItem={renderNodePickerItem}
    />
  );
}
