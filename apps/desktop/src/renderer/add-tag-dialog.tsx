// Purpose: Provides the Add Tag dialog for applying or creating supertags from menus and headers.

import { useEffect, useRef, useState } from "react";
import { addTag, createAndApplyTag, type NodeAddress, type Workspace } from "@lode/core";
import { Dialog, Flex, Icon, List, Text, TextField } from "@cairn/ui";
import { Hash, Plus, Search } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { buildTagOptions, useTagQuery, type TagOption } from "./tag-picker.tsx";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type AddTagDialogProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  host: NodeAddress | undefined;
  onOpenChange: (open: boolean) => void;
}>;

export function AddTagDialog({ sessions, replica, host, onOpenChange }: AddTagDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const open = host !== undefined;

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open, host]);

  const { result, loading } = useTagQuery(open, sessions, replica, host, query);
  const items =
    host === undefined ? [] : buildTagOptions(replica, host, query, result, (name) => t("tag.create", name));

  const clampedIndex = items.length === 0 ? -1 : Math.min(selectedIndex, items.length - 1);

  const choose = (item: TagOption) => {
    if (host === undefined) {
      return;
    }
    if (item.kind === "existing") {
      replica.execute(addTag, [host], item.node);
    } else {
      replica.execute(createAndApplyTag, [host], item.name);
    }
    onOpenChange(false);
  };

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Content align="start" size="sm">
        <Dialog.Title>{t("tag.add")}</Dialog.Title>
        <Dialog.Body>
          <Flex direction="column" gap="3">
            <TextField.Root
              aria-label={t("tag.add")}
              onChange={(event) => {
                setQuery(event.target.value);
                setSelectedIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || items.length === 0) {
                  return;
                }
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setSelectedIndex((index) => (index + 1) % items.length);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setSelectedIndex((index) => (index - 1 + items.length) % items.length);
                } else if (event.key === "Enter" && clampedIndex >= 0) {
                  event.preventDefault();
                  choose(items[clampedIndex]!);
                }
              }}
              placeholder={t("tag.addPlaceholder")}
              ref={inputRef}
              value={query}
            >
              <TextField.Slot>
                <Icon glyph={Search} size="sm" />
              </TextField.Slot>
            </TextField.Root>
            {items.length === 0 ? (
              <Text size="label" tone="muted">
                {loading ? t("tag.loading") : result?.status === "unavailable" ? t("tag.unavailable") : t("tag.empty")}
              </Text>
            ) : (
              <List.Section>
                {items.map((item, index) => (
                  <List.Item
                    icon={item.kind === "existing" ? Hash : Plus}
                    key={item.id}
                    onClick={() => choose(item)}
                    selected={index === clampedIndex}
                  >
                    {item.label}
                  </List.Item>
                ))}
              </List.Section>
            )}
          </Flex>
        </Dialog.Body>
      </Dialog.Content>
    </Dialog.Root>
  );
}
