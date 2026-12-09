// Purpose: Renders the Cmd+K Command Line dialog powered by the unified Command Registry and active focus/selection context.

import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Dialog, Flex, Icon, Kbd, List, Text, TextField } from "@cairn/ui";
import { Terminal } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { MessageKey } from "../i18n/types.ts";
import { resolveCommandLineItems, type ResolvedCommandLineItem } from "./commands/registry.ts";
import { singleOutlineRow, targetOutlineRows, type CommandContext, type CommandGroup } from "./commands/types.ts";
import { plainText } from "./workspace-helpers.ts";

const GROUP_LABEL_KEY: Readonly<Record<CommandGroup, MessageKey>> = {
  navigation: "commandLine.groupNavigation",
  selection: "commandLine.groupSelection",
  outline: "commandLine.groupOutline",
  done: "commandLine.groupDone",
  fields: "commandLine.groupFields",
  tags: "commandLine.groupTags",
  reference: "commandLine.groupReference",
  view: "commandLine.groupView",
  danger: "commandLine.groupDanger",
  debug: "commandLine.groupDebug",
};

type CommandLineDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context: CommandContext | undefined;
}>;

function describeTarget(ctx: CommandContext): string | undefined {
  const { target, t } = ctx;
  if (target.kind === "outline-rows") {
    const rows = targetOutlineRows(ctx);
    if (rows.length > 1) {
      return t("commandLine.targetSelected", rows.length);
    }
    const single = singleOutlineRow(ctx);
    if (single !== undefined) {
      const name = plainText(single.line.name).trim() || t("nav.untitled");
      return t("commandLine.targetSingle", name);
    }
  }
  if (target.kind === "page-header") {
    return t("commandLine.targetPage", target.title || t("nav.untitled"));
  }
  if (target.kind === "table-row") {
    const name = plainText(ctx.replica.readNodeHeader(target.node).name).trim() || t("nav.untitled");
    return t("commandLine.targetSingle", name);
  }
  return undefined;
}

export function CommandLineDialog({ open, onOpenChange, context }: CommandLineDialogProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo(
    () => (open && context !== undefined ? resolveCommandLineItems(context, query) : []),
    [open, context, query],
  );
  const activeIndex = items.length === 0 ? -1 : Math.min(selectedIndex, items.length - 1);
  const targetBadge = context === undefined ? undefined : describeTarget(context);

  const runItem = (item: ResolvedCommandLineItem) => {
    if (item.disabled) {
      return;
    }
    onOpenChange(false);
    // Defer execution one microtask so the dialog closes cleanly before opening follow-up dialogs or focusing popovers.
    queueMicrotask(() => item.run());
  };

  return (
    <Dialog.Root onOpenChange={onOpenChange} open={open}>
      <Dialog.Content align="start" size="md">
        <Dialog.Title>{t("commandLine.title")}</Dialog.Title>
        <Dialog.Body>
          <Flex direction="column" gap="3">
            {targetBadge !== undefined && (
              <Flex align="center" gap="2">
                <Badge size="sm" tone="info">
                  {targetBadge}
                </Badge>
              </Flex>
            )}
            <TextField.Root
              aria-label={t("commandLine.title")}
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
                } else if (event.key === "Home") {
                  event.preventDefault();
                  setSelectedIndex(0);
                } else if (event.key === "End") {
                  event.preventDefault();
                  setSelectedIndex(items.length - 1);
                } else if (event.key === "Enter" && activeIndex >= 0) {
                  event.preventDefault();
                  runItem(items[activeIndex]!);
                }
              }}
              placeholder={t("commandLine.placeholder")}
              ref={inputRef}
              value={query}
            >
              <TextField.Slot>
                <Icon glyph={Terminal} size="sm" />
              </TextField.Slot>
            </TextField.Root>

            {items.length === 0 ? (
              <Text size="label" tone="muted">
                {t("commandLine.empty")}
              </Text>
            ) : (
              <List.Section>
                {items.map((item, index) => (
                  <List.Item
                    description={t(GROUP_LABEL_KEY[item.group] as "commandLine.groupNavigation")}
                    disabled={item.disabled}
                    icon={item.icon}
                    key={item.id}
                    onClick={() => runItem(item)}
                    selected={index === activeIndex}
                    trailing={item.shortcut !== undefined ? <Kbd>{item.shortcut}</Kbd> : undefined}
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
