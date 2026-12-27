// Purpose: Provides the quick-search palette for jumping to any node or supertag across thin EditorWorkspace sessions.

import { useEffect, useMemo, useRef, useState } from "react";
import type { DocId, NodeAddress } from "@lode/core/client";
import { Chip, CommandPalette, Flex, Icon, Outline, Text, type SuggestionItem } from "@cairn/ui";
import { Search } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { restoreFocusAfterOverlay, type FocusRegionKind } from "./command-host-types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { GlobalRecentNode } from "./navigation-history.ts";
import {
  resolveRecentSearchItemsAsync,
  resolveSearchDialogView,
  type RecentSearchEntry,
  type WindowSearchEntry,
} from "./search-recents.ts";
import { supertagHueByName } from "./supertag-hue.ts";
import type { WindowSearch, WorkspaceSessions } from "./workspace-sessions.ts";

type SearchDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions: WorkspaceSessions;
  activeAreaIds?: readonly DocId[];
  recentNodes?: readonly GlobalRecentNode[];
  onSelectNode: (workspace: EditorWorkspace, node: NodeAddress) => void;
}>;

type SearchPaletteItem = SuggestionItem & (Readonly<{ kind: "hit"; hit: WindowSearchEntry }> | RecentSearchEntry);

export function SearchDialog({
  open,
  onOpenChange,
  sessions,
  activeAreaIds,
  recentNodes = [],
  onSelectNode,
}: SearchDialogProps) {
  const { t } = useI18n();
  const { scopeRegistry, ui, vimHost } = useCommandHost();
  const [query, setQuery] = useState("");
  const [response, setResponse] = useState<{ term: string; value: WindowSearch }>();
  const [lastEntries, setLastEntries] = useState<readonly WindowSearchEntry[]>();
  const [recentItems, setRecentItems] = useState<readonly RecentSearchEntry[]>([]);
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
      setLastEntries(undefined);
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

  const isEmptyQuery = query.trim() === "";

  useEffect(() => {
    if (!open || !isEmptyQuery) {
      return;
    }
    let cancelled = false;
    void resolveRecentSearchItemsAsync(
      sessions,
      recentNodes,
      activeAreaIds,
      t("search.recentGroup"),
      t("nav.untitled"),
    ).then((resolved) => {
      if (!cancelled) {
        setRecentItems(resolved);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, isEmptyQuery, sessions, recentNodes, activeAreaIds, t]);

  useEffect(() => {
    setSelectionStatus(undefined);
    if (!open || isEmptyQuery) {
      setResponse(undefined);
      setLastEntries(undefined);
      return;
    }
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const value = await sessions.searchNodes(query, 16, lifetime.signal);
      if (!lifetime.signal.aborted) {
        setResponse({ term: query, value });
        if (!value.unavailable && (!value.pending || value.entries.length > 0)) {
          setLastEntries(value.entries);
        }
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
  }, [open, isEmptyQuery, query, sessions]);

  const { entries: results, emptyKey } = useMemo(
    () => resolveSearchDialogView(query, response, lastEntries),
    [query, response, lastEntries],
  );

  const items = useMemo<readonly SearchPaletteItem[]>(() => {
    if (isEmptyQuery) {
      return open ? recentItems : [];
    }
    return results.map((entry) => ({
      id: `${entry.workspace}:${entry.node}`,
      label: entry.name.trim() === "" ? t("nav.untitled") : entry.name,
      kind: "hit",
      hit: entry,
    }));
  }, [isEmptyQuery, open, recentItems, results, t]);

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
      const check = await item.workspace.query({ kind: "navigationResolve", nodes: [item.node] }).catch(() => []);
      if (!check[0]?.canNavigateTo) {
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
    const targetWs = sessions.space.workspace(item.hit.workspace);
    if (target.status !== "ready" || targetWs === undefined) {
      setSelectionStatus("gone");
      return;
    }
    selectedHitRef.current = true;
    onOpenChange(false);
    onSelectNode(targetWs, target.node);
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
      height="fixed"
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
