// Purpose: Provides the quick-search palette for jumping to any node or supertag across workspaces, with cross-workspace Recently viewed on empty query.

import { useEffect, useMemo, useRef, useState } from "react";
import { sameAddress, type NodeAddress, type NodeId, type Workspace } from "@lode/core";
import { Chip, CommandPalette, Flex, Icon, Outline, Text, type SuggestionItem } from "@cairn/ui";
import { Search } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { restoreFocusAfterOverlay, type FocusRegionKind } from "./command-host-types.ts";
import type { GlobalRecentNode } from "./navigation-history.ts";
import { supertagHueByName } from "./supertag-hue.ts";
import { plainText } from "./workspace-helpers.ts";
import type { WindowSearch, WorkspaceSessions } from "./workspace-sessions.ts";

const MAX_RECENT_RESULTS = 30;

type SearchDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions: WorkspaceSessions;
  recentNodes?: readonly GlobalRecentNode[];
  onSelectNode: (workspace: Workspace, node: NodeAddress) => void;
}>;

type WindowSearchEntry = WindowSearch["entries"][number];

type SearchPaletteItem = SuggestionItem &
  (
    | Readonly<{ kind: "hit"; hit: WindowSearchEntry }>
    | Readonly<{
        kind: "recent";
        workspace: Workspace;
        node: NodeId;
        name: string;
        tags: readonly string[];
        isSupertag: boolean;
      }>
  );

/** Resolves valid cross-workspace recently visited entries for an empty `Cmd+S` search query (aligned with reference `NX`). */
export function resolveRecentSearchItems(
  sessions: WorkspaceSessions,
  recentNodes: readonly GlobalRecentNode[],
  groupLabel: string,
  untitledLabel: string,
): readonly Extract<SearchPaletteItem, { kind: "recent" }>[] {
  const items: Extract<SearchPaletteItem, { kind: "recent" }>[] = [];
  const seen = new Set<string>();
  for (const recent of recentNodes) {
    const key = `${recent.workspaceId}:${recent.node}`;
    if (seen.has(key)) {
      continue;
    }
    const workspace = sessions.space.workspace(recent.workspaceId);
    if (workspace === undefined) {
      continue;
    }
    if (
      sameAddress(recent.node, workspace.system.home) ||
      sameAddress(recent.node, workspace.system.trash) ||
      sameAddress(recent.node, workspace.system.schema) ||
      sameAddress(recent.node, workspace.system.library) ||
      !workspace.canNavigateTo(recent.node)
    ) {
      continue;
    }
    const header = workspace.readNodeHeader(recent.node);
    if (header.isFieldDefinition) {
      continue;
    }
    const name = plainText(header.name);
    const tags = header.tags.map((tag) => plainText(tag.name)).filter((tag) => tag.trim() !== "");
    seen.add(key);
    items.push({
      id: key,
      label: name.trim() === "" ? untitledLabel : name,
      group: groupLabel,
      kind: "recent",
      workspace,
      node: recent.node,
      name,
      tags,
      isSupertag: header.isSupertag,
    });
    if (items.length >= MAX_RECENT_RESULTS) {
      break;
    }
  }
  return items;
}

export function SearchDialog({ open, onOpenChange, sessions, recentNodes = [], onSelectNode }: SearchDialogProps) {
  const { t } = useI18n();
  const { scopeRegistry, ui, vimHost } = useCommandHost();
  const [query, setQuery] = useState("");
  const [response, setResponse] = useState<{ term: string; value: WindowSearch }>();
  const [selectionStatus, setSelectionStatus] = useState<"opening" | "notCaughtUp" | "gone">();
  const opening = useRef<AbortController | undefined>(undefined);
  const preOpenFocusRef = useRef<Readonly<{ el: HTMLElement | null; region?: FocusRegionKind }>>({ el: null });
  const selectedHitRef = useRef(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open) {
      vimHost.onOverlayOpen();
      if (!wasOpenRef.current) {
        preOpenFocusRef.current = {
          el: document.activeElement instanceof HTMLElement ? document.activeElement : null,
          region: scopeRegistry.findInActivePath((scope) => scope.data?.region),
        };
        selectedHitRef.current = false;
      }
      setQuery("");
      setResponse(undefined);
    } else if (wasOpenRef.current && !selectedHitRef.current) {
      const saved = preOpenFocusRef.current;
      requestAnimationFrame(() => restoreFocusAfterOverlay(saved.el, saved.region, scopeRegistry));
    }
    wasOpenRef.current = open;
  }, [open, scopeRegistry, vimHost]);

  useEffect(() => {
    if (!open) {
      return;
    }
    return scopeRegistry.register({
      id: "__overlay:search__",
      layer: "overlay",
      order: 90,
      data: { region: "search" },
    });
  }, [open, scopeRegistry]);

  useEffect(() => {
    setSelectionStatus(undefined);
    if (!open || query.trim() === "") {
      return;
    }
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const value = await sessions.searchNodes(query, 16, lifetime.signal);
      if (!lifetime.signal.aborted) {
        setResponse({ term: query, value });
        if (value.pending) {
          timer = setTimeout(() => void load(), 200);
        }
      }
    };
    timer = setTimeout(() => void load(), 100);
    return () => {
      lifetime.abort();
      opening.current?.abort();
      clearTimeout(timer);
    };
  }, [open, query, sessions]);

  const isEmptyQuery = query.trim() === "";
  const current = response?.term === query ? response.value : undefined;
  const results = useMemo(() => current?.entries ?? [], [current]);
  const emptyKey = current?.unavailable
    ? "search.unavailable"
    : !isEmptyQuery && (current === undefined || current.pending)
      ? "search.waiting"
      : "search.empty";

  const items = useMemo<readonly SearchPaletteItem[]>(() => {
    if (isEmptyQuery) {
      return open ? resolveRecentSearchItems(sessions, recentNodes, t("search.recentGroup"), t("nav.untitled")) : [];
    }
    return results.map((entry) => ({
      id: `${entry.workspace}:${entry.node}`,
      label: entry.name.trim() === "" ? t("nav.untitled") : entry.name,
      kind: "hit",
      hit: entry,
    }));
  }, [isEmptyQuery, open, recentNodes, results, sessions, t]);

  const renderSearchHit = (item: SearchPaletteItem) => {
    const entry = item.kind === "hit" ? item.hit : item;
    const rawName = entry.name.trim();
    const displayName = rawName === "" ? t("nav.untitled") : rawName;
    if (entry.isSupertag) {
      return (
        <Flex align="center" flexGrow="1" gap="1" minWidth="0">
          <Chip hue={supertagHueByName(displayName)} inline prefix="#">
            {displayName}
          </Chip>
        </Flex>
      );
    }
    const hues = entry.tags
      .map((tag) => supertagHueByName(tag))
      .filter((hue): hue is NonNullable<typeof hue> => hue !== undefined)
      .slice(0, 4);
    return (
      <>
        <span aria-hidden className="cairn-SuggestionLeading">
          <Outline.Bullet hues={hues} />
        </span>
        <span className="cairn-SuggestionText">
          <Flex align="center" gap="1" minWidth="0" wrap="wrap">
            <Text size="label" tone={rawName === "" ? "subtle" : "default"}>
              {displayName}
            </Text>
            {entry.tags.slice(0, 3).map((tag) => (
              <Chip hue={supertagHueByName(tag)} inline key={tag} prefix="#">
                {tag}
              </Chip>
            ))}
          </Flex>
        </span>
      </>
    );
  };

  const choose = async (item: SearchPaletteItem) => {
    if (item.kind === "recent") {
      if (!item.workspace.canNavigateTo(item.node)) {
        setSelectionStatus("gone");
        return;
      }
      selectedHitRef.current = true;
      onOpenChange(false);
      onSelectNode(item.workspace, item.node);
      requestAnimationFrame(() => void ui.focusMain());
      return;
    }
    opening.current?.abort();
    const selection = new AbortController();
    opening.current = selection;
    setSelectionStatus("opening");
    const target = await sessions.openSearchHit(item.hit, selection.signal);
    if (selection.signal.aborted) {
      return;
    }
    opening.current = undefined;
    if (target.status !== "opened") {
      setSelectionStatus(target.status);
      return;
    }
    selectedHitRef.current = true;
    onOpenChange(false);
    onSelectNode(target.workspace, target.node);
    requestAnimationFrame(() => void ui.focusMain());
  };

  const statusText =
    selectionStatus === undefined
      ? undefined
      : t(
          selectionStatus === "opening"
            ? "search.opening"
            : selectionStatus === "gone"
              ? "search.gone"
              : "search.openPending",
        );

  return (
    <CommandPalette
      emptyLabel={t(emptyKey)}
      items={items}
      label={t("search.title")}
      leading={<Icon glyph={Search} size="sm" />}
      onOpenChange={onOpenChange}
      onQueryChange={setQuery}
      onSelect={(item) => void choose(item)}
      open={open}
      placeholder={t("search.placeholder")}
      query={query}
      renderItem={renderSearchHit}
      size="md"
      status={statusText}
    />
  );
}
