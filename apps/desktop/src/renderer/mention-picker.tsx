// Purpose: Provides the inline `@` / `[[` node mention completion popup with session-bound input-gated pending acceptance.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { addressKey, type DocId, type InlineMentionChoice, type NodeId } from "@lode/core/client";
import { Icon, SuggestionList, useSuggestionList, type SuggestionKeyboardEvent } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { useJapaneseReaderRevision } from "./japanese-reader.ts";
import {
  attachPendingMentionGate,
  isEventWithinPendingOwner,
  isFocusWithinPendingOwner,
  resolveActiveSourceEditor,
  resolveAuthoritativeMentionChoice,
} from "./mention-commit.ts";
import {
  buildMentionOptions,
  handleMentionKeyDown,
  MENTION_KEY_BINDINGS,
  resolveMentionItemChoice,
} from "./mention-picker-data.ts";
import { renderNodePickerItem } from "./node-picker-item.tsx";
import {
  positionInlinePopup,
  type InlineCompletionAccepted,
  type InlineCompletionSession,
} from "./use-inline-completion-host.ts";
import { useMentionQuery } from "./use-mention-query.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export {
  buildMentionOptions,
  handleMentionKeyDown,
  MENTION_CREATE_ID,
  MENTION_KEY_BINDINGS,
  resolveMentionItemChoice,
  type MentionKeyContext,
  type MentionOption,
} from "./mention-picker-data.ts";
export { selectReusableMentionQuery, useMentionQuery, type ActiveMentionQuery } from "./use-mention-query.ts";

type PendingAcceptState = Readonly<{
  abort: AbortController;
  disposeGate: () => void;
  sourceEditor: HTMLElement | null;
}>;

type InlineMentionPopupProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: EditorWorkspace;
  session: InlineCompletionSession;
  recentNodesFor: (workspaceId: DocId) => readonly NodeId[];
  onAccepted: (result: InlineCompletionAccepted) => void;
  onDismiss: () => void;
  isSessionActive?: () => boolean;
  keyHandlerRef: { current: ((event: SuggestionKeyboardEvent) => boolean) | undefined };
}>;

export function InlineMentionPopup({
  sessions,
  replica,
  session,
  recentNodesFor,
  onAccepted,
  onDismiss,
  isSessionActive,
  keyHandlerRef,
}: InlineMentionPopupProps) {
  const { t } = useI18n();
  useJapaneseReaderRevision();
  const panelRef = useRef<HTMLDivElement>(null);
  const pendingAcceptRef = useRef<PendingAcceptState | undefined>(undefined);
  const [pendingAccept, setPendingAccept] = useState(false);
  const query = session.trigger.query;
  const trimmed = query.trim();
  const sessionKey = `${addressKey(session.host)}:${String(session.trigger.start)}:${session.trigger.prefix}:${query}`;
  const recentNodes = recentNodesFor(replica.id);

  const { result, suggestions, previousItems, loading, captureActiveQuery } = useMentionQuery(
    true,
    sessions,
    replica,
    session.host,
    session.parent,
    query,
    recentNodes,
  );
  const { items, defaultActiveId } = buildMentionOptions(
    query,
    suggestions,
    t,
    <Icon glyph={Plus} size="xs" />,
    previousItems,
  );

  const cancelPendingAccept = () => {
    const active = pendingAcceptRef.current;
    if (active === undefined) {
      return;
    }
    pendingAcceptRef.current = undefined;
    active.disposeGate();
    active.abort.abort();
    setPendingAccept(false);
  };

  useEffect(() => () => cancelPendingAccept(), [sessionKey]);

  const dismissPopup = () => {
    cancelPendingAccept();
    onDismiss();
  };

  const commitChoice = (choice: InlineMentionChoice, forceInline: boolean) => {
    if (isSessionActive !== undefined && !isSessionActive()) {
      return;
    }
    void replica
      .dispatch({
        kind: "completeInlineMention",
        host: session.host,
        parent: session.parent,
        range: { start: session.trigger.start, end: session.trigger.end },
        expectedText: `${session.trigger.prefix}${session.trigger.query}`,
        choice,
        query: session.trigger.query,
        forceInline,
        hostKey: session.hostKey,
      })
      .then((completed) => {
        if (isSessionActive !== undefined && !isSessionActive()) {
          return;
        }
        const inner = completed?.result;
        if (completed === undefined || inner === undefined) {
          dismissPopup();
          return;
        }
        if (inner.kind === "inline") {
          onAccepted({
            host: inner.host,
            caret: inner.caret,
            resolvedHost: completed.resolvedHost,
          });
        } else {
          onAccepted({
            host: session.host,
            caret: completed.plainRefNameLen ?? 0,
            replacedWith: inner.reused ? undefined : inner.node,
            replacedWithKey: inner.reused ? undefined : completed.replacedWithKey,
            resolvedHost: completed.resolvedHost,
          });
        }
      })
      .catch(() => {
        dismissPopup();
      });
  };

  const visibleItems = pendingAccept ? [] : items;

  const controller = useSuggestionList({
    items: visibleItems,
    sessionKey,
    defaultActiveId: pendingAccept ? null : defaultActiveId,
    keyBindings: MENTION_KEY_BINDINGS,
    onAccept: (item, modifiers) => {
      if (pendingAcceptRef.current !== undefined) {
        return;
      }
      const { choice, forceInline } = resolveMentionItemChoice(item, modifiers);
      commitChoice(choice, forceInline);
    },
    onDismiss: dismissPopup,
  });

  const latestKeyHandler = useRef<(event: SuggestionKeyboardEvent) => boolean>(() => false);
  latestKeyHandler.current = (event) => {
    const activePending = pendingAcceptRef.current;
    if (
      activePending !== undefined &&
      !isEventWithinPendingOwner(event, activePending.sourceEditor, panelRef.current)
    ) {
      dismissPopup();
      return false;
    }
    return handleMentionKeyDown(event, {
      items,
      selectedId: controller.selectedId,
      loading,
      pendingAccept: pendingAccept || activePending !== undefined,
      onAcceptChoice: commitChoice,
      onAcceptFreshDefault: (forceInline) => {
        if (pendingAcceptRef.current !== undefined) {
          return;
        }
        const initialResult = captureActiveQuery();
        const abort = new AbortController();
        const sourceEditor = resolveActiveSourceEditor();
        const disposeGate = attachPendingMentionGate({
          sourceEditor,
          popupPanel: panelRef.current,
          onCancel: cancelPendingAccept,
          onDismiss: dismissPopup,
        });
        const pending: PendingAcceptState = { abort, disposeGate, sourceEditor };
        pendingAcceptRef.current = pending;
        setPendingAccept(true);
        void resolveAuthoritativeMentionChoice({
          sessions,
          replica,
          host: session.host,
          parent: session.parent,
          query: session.trigger.query,
          signal: abort.signal,
          initialResult,
        })
          .then((choice) => {
            if (pendingAcceptRef.current !== pending || abort.signal.aborted) {
              return;
            }
            pendingAcceptRef.current = undefined;
            disposeGate();
            setPendingAccept(false);
            if (isSessionActive !== undefined && !isSessionActive()) {
              return;
            }
            if (!isFocusWithinPendingOwner(sourceEditor, panelRef.current)) {
              onDismiss();
              return;
            }
            if (choice === undefined) {
              onDismiss();
              return;
            }
            commitChoice(choice, forceInline);
          })
          .catch(() => {
            if (pendingAcceptRef.current === pending) {
              cancelPendingAccept();
            }
          });
      },
      onDismiss: dismissPopup,
      forwardToController: controller.handleKeyDown,
    });
  };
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
  }, [session, visibleItems.length]);

  const emptyLabel = pendingAccept
    ? t("mention.resolving")
    : trimmed === ""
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
      height="fixed"
      items={visibleItems}
      label={t("mention.pickerLabel")}
      panelRef={panelRef}
      renderItem={renderNodePickerItem}
    />
  );
}
