// Purpose: Renders the Node-first PickerPopover for Options, Instance, and Search-predicate field values with Supertag/bullet identity and inline option creation.

import { useState, type ReactElement } from "react";
import {
  addFieldOption,
  addressKey,
  pickFieldOption,
  storedNode,
  type FieldConfig,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Icon, IconButton, PickerPopover, Text } from "@cairn/ui";
import { Check, ChevronDown, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { FieldValueContext } from "./field-helpers.ts";
import { useJapaneseReaderRevision } from "./japanese-reader.ts";
import {
  buildNodePickerItem,
  filterAndRankNodePickerItems,
  renderNodePickerItem,
  type NodePickerSuggestionItem,
} from "./node-picker-item.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

type OptionPickerEntry = NodePickerSuggestionItem &
  (
    | Readonly<{ kind: "option"; node: NodeId }>
    | Readonly<{ kind: "create-option"; name: string }>
    | Readonly<{ kind: "add-blank" }>
  );

type FieldOptionPickerProps = Readonly<{
  replica: Workspace;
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
  const optionIds = useWorkspaceRead(
    replica,
    () => (open && fieldDefinition !== undefined ? replica.readFieldOptions(fieldDefinition) : []),
    [fieldDefKey, open],
    (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
  );

  const applyPickedOption = (optionId: NodeId) => {
    const mode = config.cardinality === "list" && context !== "search" ? "append" : "replace";
    replica.execute(pickFieldOption, tupleAddress, optionId, mode);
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

    const builtOptions: OptionPickerEntry[] = optionIds.map((optionId) => ({
      ...buildNodePickerItem(replica, optionId, t, {
        group: context === "search" ? t("field.optionsBreadcrumb") : undefined,
        selected: selectedIds.has(optionId),
      }),
      kind: "option" as const,
      node: optionId,
    }));
    entries.push(...filterAndRankNodePickerItems(builtOptions, query));

    if (config.dataType === "options" && context !== "search" && fieldDefinition !== undefined) {
      const hasExactMatch = optionIds.some(
        (id) => (plainText(replica.readNodeHeader(id).name).trim() || t("nav.untitled")).toLowerCase() === needle,
      );
      if (trimmedQuery !== "" && !hasExactMatch) {
        entries.push({
          id: "__create_option__",
          label: t("field.createNamedOption", trimmedQuery),
          leading: <Icon glyph={Plus} size="xs" />,
          kind: "create-option",
          name: trimmedQuery,
        });
      } else if (trimmedQuery === "") {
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
      const created = replica.execute(addFieldOption, fieldDefinition, entry.name);
      if (created !== undefined) {
        applyPickedOption(created);
      }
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
