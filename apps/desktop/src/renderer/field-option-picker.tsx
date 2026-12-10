// Purpose: Renders the searchable PickerPopover for Options, Instance, and Search-predicate field values with inline option creation.

import { useState, type ReactElement } from "react";
import {
  addFieldOption,
  addFieldValue,
  addressKey,
  replaceFieldValue,
  storedNode,
  type FieldConfig,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Icon, IconButton, PickerPopover, Text, type SuggestionItem } from "@cairn/ui";
import { Check, ChevronDown, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { FieldValueContext } from "./field-helpers.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

type OptionPickerEntry = SuggestionItem &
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
}: FieldOptionPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const fieldDefKey = fieldDefinition === undefined ? "" : addressKey(fieldDefinition);
  const optionItems = useWorkspaceRead(
    replica,
    () =>
      open && fieldDefinition !== undefined
        ? replica.readFieldOptions(fieldDefinition).map((optionId) => ({
            id: optionId,
            label: plainText(replica.readNodeHeader(optionId).name).trim() || t("nav.untitled"),
          }))
        : [],
    [fieldDefKey, open, t],
    (a, b) => a.length === b.length && a.every((item, i) => item.id === b[i]!.id && item.label === b[i]!.label),
  );

  const applyPickedOption = (optionId: NodeId) => {
    if (config.cardinality === "list" && context !== "search") {
      replica.execute(addFieldValue, tupleAddress, optionId);
      return;
    }
    replica.execute(replaceFieldValue, tupleAddress, optionId);
  };

  const selectedIds = new Set(valueNodes.map((node) => storedNode(node)));
  const trimmedQuery = query.trim();
  const needle = trimmedQuery.toLowerCase();
  const entries: OptionPickerEntry[] = [];

  if (open) {
    if (context === "search") {
      const predicates: readonly Readonly<{ id: NodeId; label: string }>[] = [
        { id: replica.system.searchSet, label: t("liveSearch.predicateSet") },
        { id: replica.system.searchNotSet, label: t("liveSearch.predicateNotSet") },
        { id: replica.system.searchDefined, label: t("liveSearch.predicateDefined") },
        { id: replica.system.searchNotDefined, label: t("liveSearch.predicateNotDefined") },
      ];
      for (const predicate of predicates) {
        if (needle === "" || predicate.label.toLowerCase().includes(needle)) {
          entries.push({
            id: predicate.id,
            label: predicate.label,
            group: t("liveSearch.operators"),
            trailing: selectedIds.has(predicate.id) ? <Icon glyph={Check} size="xs" /> : undefined,
            kind: "option",
            node: predicate.id,
          });
        }
      }
    }

    for (const option of optionItems) {
      if (needle === "" || option.label.toLowerCase().includes(needle)) {
        entries.push({
          id: addressKey(option.id),
          label: option.label,
          group: context === "search" ? t("field.optionsBreadcrumb") : undefined,
          trailing: selectedIds.has(option.id) ? <Icon glyph={Check} size="xs" /> : undefined,
          kind: "option",
          node: option.id,
        });
      }
    }

    if (config.dataType === "options" && context !== "search" && fieldDefinition !== undefined) {
      const hasExactMatch = optionItems.some((option) => option.label.toLowerCase() === needle);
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
      onOpenChange={setOpen}
      onQueryChange={setQuery}
      onSelect={handleSelect}
      open={open}
      placeholder={t("field.searchOptionsPlaceholder")}
      query={query}
      trigger={trigger}
    />
  );
}
