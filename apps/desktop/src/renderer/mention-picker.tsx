// Purpose: Provides the inline `@` / `[[` node mention completion popup and shared daemon mention query hook.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  addressKey,
  completeInlineMention,
  type DocId,
  type InlineMentionChoice,
  type NodeAddress,
  type NodeId,
  type SearchEntry,
  type Workspace,
} from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import { Icon, SuggestionList, useSuggestionList, type SuggestionKeyboardEvent } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { matchesLiveInlineTrigger } from "./inline-trigger.ts";
import { ensureBrowserJapaneseKanjiReader, useJapaneseReaderRevision } from "./japanese-reader.ts";
import { commitDetachedMentionAcceptance } from "./mention-commit.ts";
import {
  buildMentionOptions,
  handleMentionKeyDown,
  isLocalMentionReadingsMissing,
  isMentionQueryPending,
  MENTION_KEY_BINDINGS,
  MENTION_LIMIT,
  resolveMentionItemChoice,
} from "./mention-picker-data.ts";
import { renderNodePickerItem } from "./node-picker-item.tsx";
import {
  positionInlinePopup,
  type InlineCompletionAccepted,
  type InlineCompletionSession,
} from "./use-inline-completion-host.ts";
import { runsTextLength } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export {
  buildMentionOptions,
  handleMentionKeyDown,
  MENTION_CREATE_ID,
  MENTION_KEY_BINDINGS,
  resolveFreshDefaultMentionChoice,
  resolveMentionItemChoice,
  type MentionKeyContext,
  type MentionOption,
} from "./mention-picker-data.ts";

type ActiveQueryHandle = {
  key: string;
  promise: Promise<SearchResult>;
  detached: boolean;
  cancelTimer: () => void;
};

export function useMentionQuery(
  open: boolean,
  sessions: WorkspaceSessions,
  replica: Workspace,
  host: NodeAddress | undefined,
  parent: NodeAddress | undefined,
  query: string,
): {
  result: SearchResult | undefined;
  previousEntries: readonly SearchEntry[] | undefined;
  loading: boolean;
  detachActiveQuery: () => SearchResult | Promise<SearchResult> | undefined;
} {
  const trimmed = query.trim();
  const hostKey = host === undefined ? "" : addressKey(host);
  const parentKey = parent === undefined ? "" : addressKey(parent);
  const scopeKey = `${replica.id}:${hostKey}:${parentKey}`;
  const requestKey = `${scopeKey}:${query}`;
  const [state, setState] = useState<{ key: string; result: SearchResult }>();
  const [lastReady, setLastReady] = useState<{ scope: string; entries: readonly SearchEntry[] }>();
  const activeQueryRef = useRef<ActiveQueryHandle | undefined>(undefined);
  const pendingTimerRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    if (!open || host === undefined || trimmed === "") {
      return;
    }
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancelTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    pendingTimerRef.current = cancelTimer;

    const load = () => {
      timer = undefined;
      const promise = sessions.searchMentions(replica.id, host, query, {
        parent,
        limit: MENTION_LIMIT,
        signal: lifetime.signal,
      });
      const handle: ActiveQueryHandle = { key: requestKey, promise, detached: false, cancelTimer };
      activeQueryRef.current = handle;
      void promise.then((result) => {
        if (lifetime.signal.aborted || handle.detached) {
          return;
        }
        setState({ key: requestKey, result });
        if (result.status === "ready" && result.kind === "mentions") {
          setLastReady({ scope: scopeKey, entries: result.entries });
        }
        if (result.status === "rebuilding" || result.status === "notCaughtUp") {
          timer = setTimeout(load, 150);
        }
      });
    };
    timer = setTimeout(load, 40);
    return () => {
      cancelTimer();
      if (pendingTimerRef.current === cancelTimer) {
        pendingTimerRef.current = undefined;
      }
      if (activeQueryRef.current?.key === requestKey && activeQueryRef.current.detached) {
        activeQueryRef.current = undefined;
        return;
      }
      lifetime.abort();
      if (activeQueryRef.current?.key === requestKey) {
        activeQueryRef.current = undefined;
      }
    };
  }, [open, sessions, replica, host, parent, query, trimmed, scopeKey, requestKey]);

  const matched = state?.key === requestKey ? state.result : undefined;

  useEffect(() => {
    if (open && matched?.status === "unavailable" && isLocalMentionReadingsMissing(replica)) {
      void ensureBrowserJapaneseKanjiReader();
    }
  }, [open, matched?.status, replica]);

  const detachActiveQuery = (): SearchResult | Promise<SearchResult> | undefined => {
    pendingTimerRef.current?.();
    if (matched !== undefined) {
      return matched;
    }
    const active = activeQueryRef.current;
    if (active !== undefined && active.key === requestKey) {
      active.detached = true;
      active.cancelTimer();
      return active.promise;
    }
    return undefined;
  };

  return {
    result: matched,
    previousEntries: lastReady?.scope === scopeKey ? lastReady.entries : undefined,
    loading: open && isMentionQueryPending(replica, query, matched),
    detachActiveQuery,
  };
}

type InlineMentionPopupProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  session: InlineCompletionSession;
  recentNodesFor: (workspaceId: DocId) => readonly NodeId[];
  onAccepted: (result: InlineCompletionAccepted) => void;
  onDismiss: () => void;
  keyHandlerRef: { current: ((event: SuggestionKeyboardEvent) => boolean) | undefined };
}>;

export function InlineMentionPopup({
  sessions,
  replica,
  session,
  recentNodesFor,
  onAccepted,
  onDismiss,
  keyHandlerRef,
}: InlineMentionPopupProps) {
  const { t } = useI18n();
  useJapaneseReaderRevision();
  const panelRef = useRef<HTMLDivElement>(null);
  const query = session.trigger.query;
  const trimmed = query.trim();

  const { result, previousEntries, loading, detachActiveQuery } = useMentionQuery(
    true,
    sessions,
    replica,
    session.host,
    session.parent,
    query,
  );
  const recentNodes = trimmed === "" ? recentNodesFor(replica.id) : [];
  const { items, defaultActiveId } = buildMentionOptions(
    replica,
    session.host,
    session.parent,
    query,
    result,
    recentNodes,
    t,
    <Icon glyph={Plus} size="xs" />,
    previousEntries,
  );

  const commitChoice = (choice: InlineMentionChoice, forceInline: boolean) => {
    if (!matchesLiveInlineTrigger(replica.readNodeHeader(session.host).name, session.trigger)) {
      onDismiss();
      return;
    }
    const completed = replica.execute(
      completeInlineMention,
      {
        host: session.host,
        parent: session.parent,
        start: session.trigger.start,
        end: session.trigger.end,
        expectedText: `${session.trigger.prefix}${session.trigger.query}`,
      },
      choice,
      { query: session.trigger.query, forceInline },
    );
    if (completed === undefined) {
      onDismiss();
      return;
    }
    if (completed.kind === "inline") {
      onAccepted({ host: completed.host, caret: completed.caret });
    } else {
      onAccepted({
        host: session.host,
        caret: runsTextLength(replica.readNodeHeader(completed.node).name),
        replacedWith: completed.reused ? undefined : completed.node,
      });
    }
  };

  const controller = useSuggestionList({
    items,
    sessionKey: `${addressKey(session.host)}:${String(session.trigger.start)}:${session.trigger.prefix}:${query}`,
    defaultActiveId,
    keyBindings: MENTION_KEY_BINDINGS,
    onAccept: (item, modifiers) => {
      const { choice, forceInline } = resolveMentionItemChoice(item, modifiers);
      commitChoice(choice, forceInline);
    },
    onDismiss,
  });

  const latestKeyHandler = useRef<(event: SuggestionKeyboardEvent) => boolean>(() => false);
  latestKeyHandler.current = (event) =>
    handleMentionKeyDown(event, {
      items,
      selectedId: controller.selectedId,
      loading,
      onAcceptChoice: commitChoice,
      onAcceptFreshDefault: (forceInline) => {
        const initialResult = detachActiveQuery();
        const trigger = session.trigger;
        const host = session.host;
        const parent = session.parent;
        onDismiss();
        void commitDetachedMentionAcceptance({
          sessions,
          replica,
          host,
          parent,
          trigger,
          forceInline,
          ensureKanjiReader: ensureBrowserJapaneseKanjiReader,
          initialResult,
          onCommitted: onAccepted,
        });
      },
      onDismiss,
      forwardToController: controller.handleKeyDown,
    });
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

  const emptyLabel =
    trimmed === ""
      ? t("mention.recentEmpty")
      : loading
        ? t("mention.loading")
        : result?.status === "unavailable"
          ? t("mention.unavailable")
          : t("mention.empty");

  return (
    <SuggestionList
      controller={controller}
      emptyLabel={emptyLabel}
      heading={trimmed === "" ? t("mention.recentHeading") : t("mention.pickerHeading")}
      items={items}
      label={t("mention.pickerLabel")}
      panelRef={panelRef}
      renderItem={renderNodePickerItem}
    />
  );
}
