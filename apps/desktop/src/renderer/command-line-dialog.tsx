// Purpose: Renders the Cmd+K Command Line powered by Cairn CommandPalette and the unified Command Registry.

import { useEffect, useMemo, useState } from "react";
import { CommandPalette, Icon, Kbd, type SuggestionItem } from "@cairn/ui";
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

type PaletteCommandItem = SuggestionItem & Readonly<{ command: ResolvedCommandLineItem }>;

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

  useEffect(() => {
    if (open) {
      setQuery("");
    }
  }, [open]);

  const items = useMemo<readonly PaletteCommandItem[]>(
    () =>
      open && context !== undefined
        ? resolveCommandLineItems(context, query).map((item) => ({
            id: item.id,
            label: item.label,
            group: t(GROUP_LABEL_KEY[item.group] as "commandLine.groupNavigation"),
            leading: item.icon === undefined ? undefined : <Icon glyph={item.icon} size="xs" />,
            trailing: item.shortcut !== undefined ? <Kbd>{item.shortcut}</Kbd> : undefined,
            disabled: item.disabled,
            command: item,
          }))
        : [],
    [open, context, query, t],
  );

  const targetContext = context === undefined ? undefined : describeTarget(context);

  const runItem = (entry: PaletteCommandItem) => {
    if (entry.command.disabled) {
      return;
    }
    onOpenChange(false);
    // Defer execution one microtask so the palette closes cleanly before opening follow-up dialogs or popovers.
    queueMicrotask(() => entry.command.run());
  };

  return (
    <CommandPalette
      context={targetContext}
      emptyLabel={t("commandLine.empty")}
      items={items}
      label={t("commandLine.title")}
      leading={<Icon glyph={Terminal} size="sm" />}
      onOpenChange={onOpenChange}
      onQueryChange={setQuery}
      onSelect={runItem}
      open={open}
      placeholder={t("commandLine.placeholder")}
      query={query}
      size="md"
    />
  );
}
