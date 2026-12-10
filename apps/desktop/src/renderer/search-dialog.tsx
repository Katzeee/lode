// Purpose: Provides the quick-search palette for jumping to any node or supertag across the workspace via Cairn CommandPalette.

import { useEffect, useMemo, useRef, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import { Chip, CommandPalette, Flex, Icon, type SuggestionItem } from "@cairn/ui";
import { FileText, Hash, Search } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { SearchHit } from "./session-search.ts";
import { supertagHueByName } from "./supertag-hue.ts";
import type { WindowSearch, WorkspaceSessions } from "./workspace-sessions.ts";

type SearchDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions: WorkspaceSessions;
  onSelectNode: (workspace: Workspace, node: NodeAddress) => void;
}>;

type SearchPaletteItem = SuggestionItem & Readonly<{ hit: SearchHit }>;

export function SearchDialog({ open, onOpenChange, sessions, onSelectNode }: SearchDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [response, setResponse] = useState<{ term: string; value: WindowSearch }>();
  const [selectionStatus, setSelectionStatus] = useState<"opening" | "notCaughtUp" | "gone">();
  const opening = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    if (open) {
      setQuery("");
      setResponse(undefined);
    }
  }, [open]);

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

  const current = response?.term === query ? response.value : undefined;
  const results = useMemo(() => current?.entries ?? [], [current]);
  const emptyKey = current?.unavailable
    ? "search.unavailable"
    : query.trim() !== "" && (current === undefined || current.pending)
      ? "search.waiting"
      : "search.empty";

  const items = useMemo<readonly SearchPaletteItem[]>(
    () =>
      results.map((entry) => ({
        id: `${entry.workspace}:${entry.node}`,
        label: entry.name.trim() === "" ? t("nav.untitled") : entry.name,
        leading: <Icon glyph={entry.isSupertag ? Hash : FileText} size="xs" />,
        trailing:
          entry.tags.length > 0 ? (
            <Flex gap="1">
              {entry.tags.slice(0, 2).map((tag) => (
                <Chip hue={supertagHueByName(tag)} inline key={tag} prefix="#">
                  {tag}
                </Chip>
              ))}
            </Flex>
          ) : undefined,
        hit: entry,
      })),
    [results, t],
  );

  const choose = async (item: SearchPaletteItem) => {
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
    onOpenChange(false);
    onSelectNode(target.workspace, target.node);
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
      size="md"
      status={statusText}
    />
  );
}
