// Purpose: Provides the inline `#` supertag completion popup and shared daemon tag query hooks.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { addressKey, tagFromText, type NodeAddress, type NodeId, type SearchEntry, type Workspace } from "@lode/core";
import type { SearchResult } from "@lode/daemon/protocol";
import { Icon, SuggestionList, useSuggestionList, type SuggestionItem, type SuggestionListController } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { renderNodePickerItem, supertagPickerVisual, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import { matchesLiveTagTrigger, type TagTrigger } from "./tag-trigger.ts";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

export type SuggestionKeyEvent = Parameters<SuggestionListController<SuggestionItem>["handleKeyDown"]>[0];

export type TagOption = NodePickerSuggestionItem &
  (Readonly<{ kind: "existing"; node: NodeId }> | Readonly<{ kind: "create"; name: string }>);

export type TagAnchorRect = Readonly<{ left: number; top: number; bottom: number }>;

export type InlineTagSession = Readonly<{
  host: NodeAddress;
  trigger: TagTrigger;
  anchor: TagAnchorRect;
}>;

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
  session: InlineTagSession | undefined;
  onAccepted: (host: NodeAddress, caret: number) => void;
  onDismiss: () => void;
  keyHandlerRef: { current: ((event: SuggestionKeyEvent) => boolean) | undefined };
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
  const query = session?.trigger.query ?? "";
  const { result, loading } = useTagQuery(session !== undefined, sessions, replica, session?.host, query);
  const items =
    session === undefined ? [] : buildTagOptions(replica, session.host, query, result, (name) => t("tag.create", name));

  const controller = useSuggestionList({
    items,
    sessionKey: session === undefined ? null : `${addressKey(session.host)}:${String(session.trigger.start)}`,
    onAccept: (item) => {
      if (session === undefined) {
        return;
      }
      if (!matchesLiveTagTrigger(replica.readNodeHeader(session.host).name, session.trigger)) {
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
        onAccepted(session.host, session.trigger.start);
      } else {
        onDismiss();
      }
    },
    onDismiss,
  });

  keyHandlerRef.current = session === undefined ? undefined : controller.handleKeyDown;

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (session === undefined || panel === null) {
      return;
    }
    const margin = 8;
    const width = panel.offsetWidth || 288;
    const height = panel.offsetHeight || 200;
    const left = Math.max(margin, Math.min(session.anchor.left, window.innerWidth - width - margin));
    const below = session.anchor.bottom + 4;
    const top =
      below + height <= window.innerHeight - margin ? below : Math.max(margin, session.anchor.top - height - 4);
    panel.style.left = `${String(left)}px`;
    panel.style.top = `${String(top)}px`;
  }, [session, items.length]);

  if (session === undefined) {
    return null;
  }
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
