// Purpose: Provides the inline `#` supertag completion popup and shared daemon tag query hooks.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { addressKey, tagFromText, type NodeAddress, type NodeId, type SearchEntry, type Workspace } from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import { Icon, SuggestionList, useSuggestionList, type SuggestionKeyboardEvent } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { matchesLiveInlineTrigger } from "./inline-trigger.ts";
import { renderNodePickerItem, supertagPickerVisual, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import {
  positionInlinePopup,
  type InlineCompletionAccepted,
  type InlineCompletionSession,
} from "./use-inline-completion-host.ts";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type TagOption = NodePickerSuggestionItem &
  (Readonly<{ kind: "existing"; node: NodeId }> | Readonly<{ kind: "create"; name: string }>);

export function useTagQuery(
  open: boolean,
  sessions: WorkspaceSessions,
  replica: Workspace,
  host: NodeAddress | undefined,
  query: string,
): { result: SearchResult | undefined; loading: boolean } {
  const hostKey = host === undefined ? "" : addressKey(host);
  const [state, setState] = useState<{ key: string; result: SearchResult }>();
  const requestKey = `${replica.id}:${hostKey}:${query}`;

  useEffect(() => {
    if (!open || host === undefined) {
      return;
    }
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const result = await sessions.searchTags(replica.id, host, query, lifetime.signal);
      if (lifetime.signal.aborted) {
        return;
      }
      setState({ key: requestKey, result });
      if (result.status === "rebuilding" || result.status === "notCaughtUp") {
        timer = setTimeout(() => void load(), 150);
      }
    };
    timer = setTimeout(() => void load(), query === "" ? 0 : 40);
    return () => {
      lifetime.abort();
      clearTimeout(timer);
    };
  }, [open, sessions, replica, host, query, requestKey]);

  const matched = state?.key === requestKey ? state.result : undefined;
  return {
    result: matched,
    loading: open && (matched === undefined || matched.status === "rebuilding" || matched.status === "notCaughtUp"),
  };
}

export function buildTagOptions(
  replica: Workspace,
  host: NodeAddress,
  query: string,
  result: SearchResult | undefined,
  formatCreate: (name: string) => string,
): TagOption[] {
  const trimmed = query.trim();
  const normalized = trimmed.toLowerCase();
  let entries: SearchEntry[] = [];
  let canCreate = false;
  if (result?.status === "ready" && result.kind === "tags") {
    entries = result.entries;
    canCreate = result.canCreate;
  } else if (result?.status === "unavailable") {
    const local = replica.readPublishedSupertags().filter((entry) => entry.name.toLowerCase().includes(normalized));
    const suggested = replica.readTextTagSuggestions(host, local, 20);
    entries = suggested.entries;
    canCreate = suggested.canCreate && trimmed !== "";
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
      leading: <Icon glyph={Plus} size="xs" />,
      kind: "create",
      name: trimmed,
    });
  }
  return options;
}

type InlineTagPopupProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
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
  const panelRef = useRef<HTMLDivElement>(null);
  const query = session.trigger.query;
  const { result, loading } = useTagQuery(true, sessions, replica, session.host, query);
  const items = buildTagOptions(replica, session.host, query, result, (name) => t("tag.create", name));

  const controller = useSuggestionList({
    items,
    sessionKey: `${addressKey(session.host)}:${String(session.trigger.start)}`,
    onAccept: (item) => {
      if (!matchesLiveInlineTrigger(replica.readNodeHeader(session.host).name, session.trigger)) {
        onDismiss();
        return;
      }
      const choice = item.kind === "existing" ? item.node : { create: item.name };
      const applied = replica.execute(
        tagFromText,
        { host: session.host, start: session.trigger.start, end: session.trigger.end },
        choice,
      );
      if (applied !== undefined) {
        onAccepted({ host: session.host, caret: session.trigger.start });
      } else {
        onDismiss();
      }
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
