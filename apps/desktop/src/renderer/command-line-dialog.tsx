// Purpose: Renders the Cmd+K Command Line with character-level match highlighting, cross-locale/synonym hints, and Frecency tracking.

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { CommandPalette, Icon, Kbd, Text, type SuggestionItem } from "@cairn/ui";
import { Terminal } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { MessageKey } from "../i18n/types.ts";
import { recordCommandUse } from "./command-frecency.ts";
import { resolveCommandLineItems, type ResolvedCommandLineItem } from "./commands/registry.ts";
import { buildCommandTargetMetaQuery, type CommandContext, type CommandGroup } from "./commands/types.ts";
import { useJapaneseReaderRevision } from "./japanese-reader.ts";
import { useEditorQuery } from "./use-editor-query.ts";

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
  onCommandExecuted?: () => void;
  context: CommandContext | undefined;
}>;

type PaletteCommandItem = SuggestionItem & Readonly<{ command: ResolvedCommandLineItem }>;

function describeTarget(ctx: CommandContext): string | undefined {
  const { describe } = ctx.target;
  if (describe === undefined) {
    return undefined;
  }
  if (describe.kind === "selected") {
    return ctx.t("commandLine.targetSelected", describe.count);
  }
  const name = describe.label.trim() || ctx.t("nav.untitled");
  return describe.kind === "page" ? ctx.t("commandLine.targetPage", name) : ctx.t("commandLine.targetSingle", name);
}

/** Splits `text` into contiguous normal and emphasized runs for matched UTF-16 character positions. */
function renderHighlightedText(text: string, positions: readonly number[]): ReactNode {
  if (positions.length === 0) {
    return text;
  }
  const marked = new Set(positions);
  const parts: ReactNode[] = [];
  let start = 0;
  while (start < text.length) {
    const isHit = marked.has(start);
    let end = start + 1;
    while (end < text.length && marked.has(end) === isHit) {
      end += 1;
    }
    const slice = text.slice(start, end);
    parts.push(
      isHit ? (
        <Text as="span" key={start} weight="semibold">
          {slice}
        </Text>
      ) : (
        <Fragment key={start}>{slice}</Fragment>
      ),
    );
    start = end;
  }
  return parts;
}

export function CommandLineDialog({ open, onOpenChange, onCommandExecuted, context }: CommandLineDialogProps) {
  const { t } = useI18n();
  const readerRevision = useJapaneseReaderRevision();
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) {
      setQuery("");
    }
  }, [open]);

  const metaQuery = useMemo(
    () => (open && context !== undefined ? buildCommandTargetMetaQuery(context) : undefined),
    [open, context],
  );
  const meta = useEditorQuery(context?.replica, metaQuery);
  const enrichedContext = useMemo(
    () => (context === undefined ? undefined : meta === undefined ? context : { ...context, meta }),
    [context, meta],
  );

  const items = useMemo<readonly PaletteCommandItem[]>(
    () =>
      open && enrichedContext !== undefined
        ? resolveCommandLineItems(enrichedContext, query).map((item) => ({
            id: item.id,
            label: item.label,
            group: t(GROUP_LABEL_KEY[item.group] as "commandLine.groupNavigation"),
            leading: item.icon === undefined ? undefined : <Icon glyph={item.icon} size="xs" />,
            trailing: item.shortcut !== undefined ? <Kbd>{item.shortcut}</Kbd> : undefined,
            disabled: item.disabled,
            command: item,
          }))
        : [],
    [open, enrichedContext, query, t, readerRevision],
  );

  const targetContext = context === undefined ? undefined : describeTarget(context);

  const renderCommandItem = (entry: PaletteCommandItem) => {
    const { command } = entry;
    return (
      <>
        {entry.leading === undefined ? null : (
          <span aria-hidden className="cairn-SuggestionLeading" data-ui="suggestion-leading">
            {entry.leading}
          </span>
        )}
        <span className="cairn-SuggestionText">
          <span className="cairn-SuggestionLabel">
            {renderHighlightedText(command.label, command.highlightPositions)}
            {command.matchedAlias !== undefined && (
              <>
                {" "}
                <Text as="span" tone="muted">
                  {"("}
                  {renderHighlightedText(command.matchedAlias.text, command.matchedAlias.positions)}
                  {")"}
                </Text>
              </>
            )}
          </span>
        </span>
        {entry.trailing === undefined ? null : <span className="cairn-SuggestionTrailing">{entry.trailing}</span>}
      </>
    );
  };

  const runItem = (entry: PaletteCommandItem) => {
    if (entry.command.disabled) {
      return;
    }
    recordCommandUse(entry.command.frecencyKey);
    onCommandExecuted?.();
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
      renderItem={renderCommandItem}
      size="md"
    />
  );
}
