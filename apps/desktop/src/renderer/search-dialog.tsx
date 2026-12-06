// Purpose: Provides the quick-search dialog for jumping to any node or supertag across the workspace.

import { useEffect, useRef, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import { Badge, Dialog, Flex, Icon, List, Text, TextField } from "@cairn/ui";
import { FileText, Hash, Search } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { SearchHit } from "./session-search.ts";
import { badgeColorProps, supertagHueByName } from "./supertag-hue.ts";
import type { WindowSearch, WorkspaceSessions } from "./workspace-sessions.ts";

type SearchDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions: WorkspaceSessions;
  onSelectNode: (workspace: Workspace, node: NodeAddress) => void;
}>;

export function SearchDialog({ open, onOpenChange, sessions, onSelectNode }: SearchDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [response, setResponse] = useState<{ term: string; value: WindowSearch }>();
  const [selectionStatus, setSelectionStatus] = useState<"opening" | "notCaughtUp" | "gone">();
  const inputRef = useRef<HTMLInputElement>(null);
  const opening = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      setResponse(undefined);
      queueMicrotask(() => inputRef.current?.focus());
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
  const results = current?.entries ?? [];
  const activeIndex = results.length === 0 ? -1 : Math.min(selectedIndex, results.length - 1);
  const message = current?.unavailable
    ? "search.unavailable"
    : query.trim() !== "" && (current === undefined || current.pending)
      ? "search.waiting"
      : "search.empty";

  const choose = async (hit: SearchHit) => {
    opening.current?.abort();
    const selection = new AbortController();
    opening.current = selection;
    setSelectionStatus("opening");
    const target = await sessions.openSearchHit(hit, selection.signal);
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

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Content align="start" size="md">
        <Dialog.Title>{t("search.title")}</Dialog.Title>
        <Dialog.Body>
          <Flex direction="column" gap="3">
            <TextField.Root
              aria-label={t("search.title")}
              onChange={(event) => {
                setQuery(event.target.value);
                setSelectedIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || results.length === 0) {
                  return;
                }
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setSelectedIndex((index) => (index + 1) % results.length);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setSelectedIndex((index) => (index - 1 + results.length) % results.length);
                } else if (event.key === "Enter" && activeIndex >= 0) {
                  event.preventDefault();
                  void choose(results[activeIndex]!);
                }
              }}
              placeholder={t("search.placeholder")}
              ref={inputRef}
              value={query}
            >
              <TextField.Slot>
                <Icon glyph={Search} size="sm" />
              </TextField.Slot>
            </TextField.Root>

            {selectionStatus !== undefined && (
              <Text size="label" tone="muted" role="status">
                {t(
                  selectionStatus === "opening"
                    ? "search.opening"
                    : selectionStatus === "gone"
                      ? "search.gone"
                      : "search.openPending",
                )}
              </Text>
            )}
            {results.length === 0 ? (
              <Text size="label" tone="muted">
                {t(message)}
              </Text>
            ) : (
              <List.Section>
                {results.map((entry, index) => {
                  return (
                    <List.Item
                      icon={entry.isSupertag ? Hash : FileText}
                      key={`${entry.workspace}:${entry.node}`}
                      onClick={() => void choose(entry)}
                      selected={index === activeIndex}
                      trailing={
                        entry.tags.length > 0 ? (
                          <Flex gap="1">
                            {entry.tags.slice(0, 2).map((tag) => {
                              const color = badgeColorProps(supertagHueByName(tag));
                              return (
                                <Badge {...color} key={tag} prefix="#" size="sm">
                                  {tag}
                                </Badge>
                              );
                            })}
                          </Flex>
                        ) : undefined
                      }
                    >
                      {entry.name.trim() === "" ? <Text tone="subtle">{t("nav.untitled")}</Text> : entry.name}
                    </List.Item>
                  );
                })}
              </List.Section>
            )}
          </Flex>
        </Dialog.Body>
      </Dialog.Content>
    </Dialog.Root>
  );
}
