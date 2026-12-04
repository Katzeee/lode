// Purpose: Provides the quick-search dialog for jumping to any node or supertag across the workspace.

import { useEffect, useMemo, useRef, useState } from "react";
import type { NodeAddress, Workspace } from "@lode/core";
import { Badge, Dialog, Flex, Icon, List, Text, TextField } from "@cairn/ui";
import { FileText, Hash, Search, Trash2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { collectSearchEntries } from "./workspace-helpers.ts";

type SearchDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  replica: Workspace;
  onSelectNode: (node: NodeAddress) => void;
}>;

export function SearchDialog({ open, onOpenChange, replica, onSelectNode }: SearchDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  const entries = useMemo(() => (open ? collectSearchEntries(replica) : []), [open, replica]);
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle === ""
      ? entries.slice(0, 12)
      : entries
          .filter(
            (entry) =>
              entry.name.toLowerCase().includes(needle) || entry.tags.some((tag) => tag.toLowerCase().includes(needle)),
          )
          .slice(0, 16);
  }, [entries, query]);

  const choose = (address: NodeAddress) => {
    onOpenChange(false);
    onSelectNode(address);
  };

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Content align="start" size="md">
        <Dialog.Title>{t("search.title")}</Dialog.Title>
        <Dialog.Body>
          <Flex direction="column" gap="3">
            <TextField.Root
              aria-label={t("search.title")}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && results[0] !== undefined) {
                  event.preventDefault();
                  choose(results[0].address);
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

            {results.length === 0 ? (
              <Text size="label" tone="muted">
                {t("search.empty")}
              </Text>
            ) : (
              <List.Section>
                {results.map((entry) => {
                  const icon = entry.container === "schema" ? Hash : entry.container === "trash" ? Trash2 : FileText;
                  return (
                    <List.Item
                      icon={icon}
                      key={entry.key}
                      onClick={() => choose(entry.address)}
                      trailing={
                        entry.tags.length > 0 ? (
                          <Flex gap="1">
                            {entry.tags.slice(0, 2).map((tag) => (
                              <Badge key={tag} size="sm">
                                {t("outline.tag", tag)}
                              </Badge>
                            ))}
                          </Flex>
                        ) : undefined
                      }
                    >
                      {entry.name.trim() === "" ? t("nav.untitled") : entry.name}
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
