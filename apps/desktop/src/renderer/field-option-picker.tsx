// Purpose: Renders the Node-first PickerPopover for Options, Instance, and Search-predicate field values with Supertag/bullet identity and inline option creation.

import { useMemo, useState, type ReactElement } from "react";
import { addressKey, storedNode, type FieldConfig, type NodeAddress, type NodeId } from "@lode/core/client";
import { Button, Icon, IconButton, PickerPopover, Text } from "@cairn/ui";
import { Check, ChevronDown, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import type { FieldValueContext } from "./field-helpers.ts";
import { useJapaneseReaderRevision } from "./japanese-reader.ts";
import {
  buildNodePickerItem,
  filterAndRankNodePickerItems,
  renderNodePickerItem,
  type NodePickerSuggestionItem,
} from "./node-picker-item.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { plainText } from "./workspace-helpers.ts";

type OptionPickerEntry = NodePickerSuggestionItem &
  (
    | Readonly<{ kind: "option"; node: NodeId }>
    | Readonly<{ kind: "create-option"; name: string }>
    | Readonly<{ kind: "add-blank" }>
  );

type FieldOptionPickerProps = Readonly<{
  replica: EditorWorkspace;
  tupleAddress: NodeAddress;
  fieldDefinition: NodeAddress | undefined;
  config: FieldConfig;
  context: FieldValueContext;
  valueNodes: readonly NodeAddress[];
  placeholder: string;
  closing: boolean;
  onAddEmptyValue: () => void;
  onClose?: () => void;
}>;

export function FieldOptionPicker({
  replica,
  tupleAddress,
  fieldDefinition,
  config,
  context,
  valueNodes,
  placeholder,
  closing,
  onAddEmptyValue,
  onClose,
}: FieldOptionPickerProps) {
  const { t } = useI18n();
  useJapaneseReaderRevision();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const fieldDefKey = fieldDefinition === undefined ? "" : addressKey(fieldDefinition);
  const optionsQuery = useMemo(
    () =>
      open && fieldDefinition !== undefined
        ? ({ kind: "fieldOptions", fieldAddress: fieldDefinition } as const)
        : undefined,
    [open, fieldDefKey],
  );
  const optionsData = useEditorQuery(replica, optionsQuery);
  const optionEntries = optionsData?.options ?? [];

  const applyPickedOption = (optionId: NodeId) => {
    const mode = config.cardinality === "list" && context !== "search" ? "append" : "replace";
    void replica.dispatch({ kind: "pickFieldOption", tupleAddress, option: optionId, mode });
  };

  const selectedIds = new Set(valueNodes.map((node) => storedNode(node)));
  const trimmedQuery = query.trim();
  const needle = trimmedQuery.toLowerCase();
  const entries: OptionPickerEntry[] = [];

  if (open) {
    if (context === "search") {
      const predicates: OptionPickerEntry[] = [
        { id: replica.system.searchSet, label: t("liveSearch.predicateSet") },
        { id: replica.system.searchNotSet, label: t("liveSearch.predicateNotSet") },
        { id: replica.system.searchDefined, label: t("liveSearch.predicateDefined") },
        { id: replica.system.searchNotDefined, label: t("liveSearch.predicateNotDefined") },
      ].map((predicate) => ({
        id: predicate.id,
        label: predicate.label,
        group: t("liveSearch.operators"),
        trailing: selectedIds.has(predicate.id) ? <Icon glyph={Check} size="xs" /> : undefined,
        kind: "option" as const,
        node: predicate.id,
      }));
      entries.push(...filterAndRankNodePickerItems(predicates, query));
    }

    const builtOptions: OptionPickerEntry[] = optionEntries
      .filter((entry): entry is typeof entry & { node: NodeId } => typeof entry.node === "string")
      .map((entry) => ({
        ...buildNodePickerItem(entry, t, {
          group: context === "search" ? t("field.optionsBreadcrumb") : undefined,
          selected: selectedIds.has(entry.node),
        }),
        kind: "option" as const,
        node: entry.node,
      }));
    entries.push(...filterAndRankNodePickerItems(builtOptions, query));

    const isSupertagInstanceField = config.dataType === "instance" && config.sourceSupertag === replica.system.supertag;
    if (
      (config.dataType === "options" || isSupertagInstanceField) &&
      context !== "search" &&
      fieldDefinition !== undefined
    ) {
      const hasExactMatch = optionEntries.some(
        (entry) => (plainText(entry.header.name).trim() || t("nav.untitled")).toLowerCase() === needle,
      );
      if (trimmedQuery !== "" && !hasExactMatch) {
        entries.push({
          id: "__create_option__",
          label: isSupertagInstanceField
            ? t("settings.journalingCreateTag", trimmedQuery)
            : t("field.createNamedOption", trimmedQuery),
          leading: <Icon glyph={Plus} size="xs" />,
          kind: "create-option",
          name: trimmedQuery,
        });
      } else if (trimmedQuery === "" && config.dataType === "options") {
        entries.push({
          id: "__add_blank__",
          label: t("field.addValue"),
          leading: <Icon glyph={Plus} size="xs" />,
          kind: "add-blank",
        });
      }
    }
  }

  const handleSelect = (entry: OptionPickerEntry) => {
    if (entry.kind === "option") {
      applyPickedOption(entry.node);
      return;
    }
    if (entry.kind === "create-option" && fieldDefinition !== undefined) {
      const mode = config.cardinality === "list" && context !== "search" ? "append" : "replace";
      void replica.dispatch({
        kind: "createAndPickFieldOption",
        tupleAddress,
        fieldAddress: fieldDefinition,
        name: entry.name,
        mode,
      });
      return;
    }
    onAddEmptyValue();
  };

  const hasValues = valueNodes.length > 0;
  const trigger: ReactElement = hasValues ? (
    <IconButton aria-label={t("view.tablePickOption")} disabled={closing} size="sm" variant="ghost">
      <Icon glyph={ChevronDown} size="xs" />
    </IconButton>
  ) : (
    <Button disabled={closing} size="sm" variant="ghost">
      <Text size="label" tone="subtle">
        {placeholder}
      </Text>
      <Icon glyph={ChevronDown} size="xs" />
    </Button>
  );

  return (
    <PickerPopover
      align={hasValues ? "end" : "start"}
      emptyLabel={t("field.noOptions")}
      items={entries}
      label={t("view.tablePickOption")}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          onClose?.();
        }
      }}
      onQueryChange={setQuery}
      onSelect={handleSelect}
      open={open}
      placeholder={t("field.searchOptionsPlaceholder")}
      query={query}
      renderItem={renderNodePickerItem}
      size="md"
      trigger={trigger}
    />
  );
}
