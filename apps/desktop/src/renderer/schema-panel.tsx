// Purpose: Provides Schema page controls for creating supertags and configuring journal default supertags.

import { useEffect, useRef, useState } from "react";
import {
  addJournalDefaultTag,
  createSupertag,
  removeJournalDefaultTag,
  type JournalGranularity,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Chip, Dialog, DropdownMenu, Flex, Icon, List, Text, TextField } from "@cairn/ui";
import { Hash, Plus, Sparkles } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { MessageKey } from "../i18n/types.ts";
import { supertagHue } from "./supertag-hue.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

const GRANULARITIES: readonly Readonly<{ key: JournalGranularity; labelKey: MessageKey; defaultTagName: string }>[] = [
  { key: "day", labelKey: "schema.journalDay", defaultTagName: "day" },
  { key: "week", labelKey: "schema.journalWeek", defaultTagName: "week" },
  { key: "month", labelKey: "schema.journalMonth", defaultTagName: "month" },
  { key: "year", labelKey: "schema.journalYear", defaultTagName: "year" },
];

type CreateSupertagDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  replica: Workspace;
  onCreated: (node: NodeId) => void;
}>;

export function CreateSupertagDialog({ open, onOpenChange, replica, onCreated }: CreateSupertagDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setName("");
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  const submit = () => {
    const trimmed = name.trim();
    if (trimmed === "") {
      return;
    }
    const created = replica.execute(createSupertag, trimmed);
    onOpenChange(false);
    onCreated(created);
  };

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Content size="sm">
        <Dialog.Title>{t("schema.newSupertagTitle")}</Dialog.Title>
        <Dialog.Body>
          <TextField.Root
            aria-label={t("schema.newSupertagTitle")}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (!event.nativeEvent.isComposing && event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
            placeholder={t("schema.newSupertagPlaceholder")}
            ref={inputRef}
            value={name}
          >
            <TextField.Slot>
              <Icon glyph={Hash} size="sm" />
            </TextField.Slot>
          </TextField.Root>
        </Dialog.Body>
        <Dialog.Actions>
          <Button onClick={() => onOpenChange(false)} size="sm" variant="secondary">
            {t("schema.cancel")}
          </Button>
          <Button disabled={name.trim() === ""} onClick={submit} size="sm">
            {t("schema.create")}
          </Button>
        </Dialog.Actions>
      </Dialog.Content>
    </Dialog.Root>
  );
}

type JournalDefaultsSectionProps = Readonly<{
  replica: Workspace;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function JournalDefaultsSection({ replica, closing, onOpenNode }: JournalDefaultsSectionProps) {
  const { t } = useI18n();
  const { published, rows, needsPreset } = useWorkspaceRead(replica, () => {
    const nextPublished = replica.readPublishedSupertags();
    const nextRows = GRANULARITIES.map(({ key, labelKey }) => {
      const configured = replica.readJournalDefaultTags(key);
      const configuredSet = new Set(configured);
      return {
        key,
        labelKey,
        configured: configured.map((tagId) => ({
          tagId,
          tagName: plainText(replica.readNodeHeader(tagId).name).trim() || t("nav.untitled"),
        })),
        available: nextPublished.filter((entry) => !configuredSet.has(entry.node)),
      };
    });
    return {
      published: nextPublished,
      rows: nextRows,
      needsPreset: nextRows.some((row) => row.configured.length === 0),
    };
  }, [t]);

  const setupDefaults = () => {
    const byName = new Map(published.map((entry) => [entry.name.trim().toLowerCase(), entry.node]));
    for (const { key, defaultTagName } of GRANULARITIES) {
      if (replica.readJournalDefaultTags(key).length > 0) {
        continue;
      }
      let tag = byName.get(defaultTagName);
      if (tag === undefined) {
        tag = replica.execute(createSupertag, defaultTagName);
        byName.set(defaultTagName, tag);
      }
      replica.execute(addJournalDefaultTag, key, tag);
    }
  };

  return (
    <Flex direction="column" gap="2">
      <List.Section description={t("schema.journalDefaultsDescription")} title={t("schema.journalDefaultsTitle")}>
        {rows.map(({ key, labelKey, configured, available }) => (
          <List.Item
            key={key}
            trailing={
              <Flex align="center" gap="1" wrap="wrap">
                {configured.map(({ tagId, tagName }) => (
                  <Chip
                    disabled={closing}
                    hue={supertagHue(tagId, tagName)}
                    inline
                    key={tagId}
                    onRemove={closing ? undefined : () => void replica.execute(removeJournalDefaultTag, key, tagId)}
                    onSelect={() => onOpenNode(tagId)}
                    prefix="#"
                    removeLabel={t("tag.remove", tagName)}
                  >
                    {tagName}
                  </Chip>
                ))}
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger>
                    <Button disabled={closing} size="sm" variant="ghost">
                      <Icon glyph={Plus} size="xs" />
                      {t("schema.addDefaultTag")}
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content align="end">
                    {available.length === 0 ? (
                      <DropdownMenu.Item disabled>
                        <Text size="label" tone="muted">
                          {t("schema.noAvailableTags")}
                        </Text>
                      </DropdownMenu.Item>
                    ) : (
                      available.map((entry) => (
                        <DropdownMenu.Item
                          key={entry.node}
                          onSelect={() => void replica.execute(addJournalDefaultTag, key, entry.node)}
                        >
                          <Icon glyph={Hash} size="sm" />
                          {t("outline.tag", entry.name)}
                        </DropdownMenu.Item>
                      ))
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              </Flex>
            }
          >
            {t(labelKey as "schema.journalDay")}
          </List.Item>
        ))}
      </List.Section>
      {needsPreset && (
        <Flex justify="start">
          <Button disabled={closing} onClick={setupDefaults} size="sm" variant="secondary">
            <Icon glyph={Sparkles} size="sm" />
            {t("schema.setupJournalTags")}
          </Button>
        </Flex>
      )}
    </Flex>
  );
}
