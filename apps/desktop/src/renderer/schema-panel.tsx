// Purpose: Provides Schema page controls for creating supertags and configuring journal default supertags.

import { useEffect, useMemo, useRef, useState } from "react";
import type { JournalGranularity, NodeAddress, NodeId } from "@lode/core/client";
import { Button, Chip, Dialog, Flex, Icon, List, PickerPopover, TextField } from "@cairn/ui";
import { Hash, Plus, Sparkles } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { MessageKey } from "../i18n/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { buildNodePickerItem, renderNodePickerItem } from "./node-picker-item.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { useEditorQuery } from "./use-editor-query.ts";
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
  replica: EditorWorkspace;
  onCreated: (node: NodeId, nameLength: number) => void;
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
    onOpenChange(false);
    void replica.dispatch({ kind: "createSupertag", name: trimmed }).then((created) => {
      if (created !== undefined) {
        onCreated(created, trimmed.length);
      }
    });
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
  replica: EditorWorkspace;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function JournalDefaultsSection({ replica, closing, onOpenNode }: JournalDefaultsSectionProps) {
  const { t } = useI18n();
  const schemaQuery = useMemo(() => ({ kind: "schemaPanel" }) as const, []);
  const data = useEditorQuery(replica, schemaQuery);

  const published = data?.publishedSupertags ?? [];
  const publishedItems = data?.publishedSupertagItems ?? [];
  const rows = GRANULARITIES.map(({ key, labelKey }) => {
    const configured = (data?.journalDefaultTags[key] ?? []).map((entry) => ({
      tagId: entry.id,
      tagName: plainText(entry.header.name).trim() || t("nav.untitled"),
    }));
    const configuredSet = new Set(configured.map((entry) => entry.tagId));
    return {
      key,
      labelKey,
      configured,
      available: publishedItems.filter((entry) => typeof entry.node === "string" && !configuredSet.has(entry.node)),
    };
  });
  const needsPreset = data !== undefined && rows.some((row) => row.configured.length === 0);

  const setupDefaults = () => {
    void (async () => {
      const byName = new Map(published.map((entry) => [entry.name.trim().toLowerCase(), entry.node]));
      for (const { key, defaultTagName } of GRANULARITIES) {
        if ((data?.journalDefaultTags[key].length ?? 0) > 0) {
          continue;
        }
        let tag = byName.get(defaultTagName);
        if (tag === undefined) {
          tag = await replica.dispatch({ kind: "createSupertag", name: defaultTagName });
          if (tag === undefined) {
            continue;
          }
          byName.set(defaultTagName, tag);
        }
        await replica.dispatch({ kind: "addJournalDefaultTag", granularity: key, tag });
      }
    })();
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
                    onRemove={
                      closing
                        ? undefined
                        : () => void replica.dispatch({ kind: "removeJournalDefaultTag", granularity: key, tag: tagId })
                    }
                    onSelect={() => onOpenNode(tagId)}
                    prefix="#"
                    removeLabel={t("tag.remove", tagName)}
                  >
                    {tagName}
                  </Chip>
                ))}
                <PickerPopover
                  align="end"
                  emptyLabel={t("schema.noAvailableTags")}
                  items={available.map((entry) => buildNodePickerItem(entry, t))}
                  label={t("schema.addDefaultTag")}
                  onSelect={(item) =>
                    void replica.dispatch({ kind: "addJournalDefaultTag", granularity: key, tag: item.id as NodeId })
                  }
                  placeholder={t("field.searchSupertagsPlaceholder")}
                  renderItem={renderNodePickerItem}
                  trigger={
                    <Button disabled={closing} size="sm" variant="ghost">
                      <Icon glyph={Plus} size="xs" />
                      {t("schema.addDefaultTag")}
                    </Button>
                  }
                />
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
