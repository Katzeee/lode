// Purpose: Provides the quick-search dialog for jumping to any node or supertag across the workspace.

import { useEffect, useRef, useState } from "react";
import type { NodeAddress, NodeReference, NodeSpace, Workspace } from "@lode/core";
import { Badge, Dialog, Flex, Icon, List, Text, TextField } from "@cairn/ui";
import { FileText, Hash, Search } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";

type SearchDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  space: NodeSpace;
  onSelectNode: (workspace: Workspace, node: NodeAddress) => void;
}>;

export function SearchDialog({ open, onOpenChange, space, onSelectNode }: SearchDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  const results = open ? space.searchNodes(query, 16) : [];

  const choose = (reference: NodeReference) => {
    const workspace = space.resolve(reference);
    if (workspace !== undefined) {
      onOpenChange(false);
      onSelectNode(workspace, reference.node);
    }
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
                  choose(results[0]);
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
                  return (
                    <List.Item
                      icon={entry.isSupertag ? Hash : FileText}
                      key={`${entry.workspace}:${entry.node}`}
                      onClick={() => choose(entry)}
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
