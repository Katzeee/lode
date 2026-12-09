// Purpose: Renders the unified field value control shared by Outline horizontal tuples, Table cells, templates, and Search expressions.

import { useState } from "react";
import {
  addressKey,
  create,
  DEFAULT_FIELD_CONFIG,
  insertReference,
  isProjected,
  replaceFieldValue,
  sameAddress,
  toggleCheckboxField,
  type NodeAddress,
  type NodeId,
} from "@lode/core";
import { Box, Button, Checkbox, DropdownMenu, Flex, Icon, IconButton, Outline, Text, Tooltip } from "@cairn/ui";
import { ChevronDown, ExternalLink, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { FieldDatePopover } from "./field-date-popover.tsx";
import {
  extractTupleHttpUrl,
  fieldPlaceholderText,
  isCheckboxTupleChecked,
  type FieldValueContext,
} from "./field-helpers.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { extendPath, pathKeyOf, plainText, stableAddressKey, type NodePath } from "./workspace-helpers.ts";

type FieldValueControlProps = Readonly<{
  tupleAddress: NodeAddress;
  tuplePath: NodePath;
  fieldDefinition: NodeAddress | undefined;
  context: FieldValueContext;
  closing: boolean;
}>;

export function FieldValueControl({
  tupleAddress,
  tuplePath,
  fieldDefinition,
  context,
  closing,
}: FieldValueControlProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { replica } = pane;
  const [optionsOpen, setOptionsOpen] = useState(false);

  const tupleKey = addressKey(tupleAddress);
  const fieldDefKey = fieldDefinition === undefined ? "" : addressKey(fieldDefinition);
  const { config, valueNodes, checkboxLabel, checkboxChecked, openableUrl, optionItems } = useWorkspaceRead(
    replica,
    () => {
      const nextConfig =
        fieldDefinition === undefined ? DEFAULT_FIELD_CONFIG : replica.readFieldConfig(fieldDefinition);
      const nextValues = replica.readOutline(tupleAddress).rows.map((row) => row.node);
      const isCheckbox = nextConfig.dataType === "checkbox" && context !== "search";
      const nextOptionItems =
        optionsOpen && fieldDefinition !== undefined
          ? replica.readFieldOptions(fieldDefinition).map((optionId) => ({
              id: optionId,
              label: plainText(replica.readNodeHeader(optionId).name).trim() || t("nav.untitled"),
            }))
          : [];
      return {
        config: nextConfig,
        valueNodes: nextValues,
        checkboxLabel: isCheckbox
          ? fieldDefinition === undefined
            ? t("field.typeCheckbox")
            : plainText(replica.readNodeHeader(fieldDefinition).name).trim() || t("field.typeCheckbox")
          : "",
        checkboxChecked: isCheckbox ? isCheckboxTupleChecked(replica, tupleAddress) : false,
        openableUrl:
          nextConfig.dataType === "url" && nextValues.length > 0
            ? extractTupleHttpUrl(replica, tupleAddress)
            : undefined,
        optionItems: nextOptionItems,
      };
    },
    [tupleKey, fieldDefKey, context, optionsOpen, t],
    (a, b) =>
      a.config.dataType === b.config.dataType &&
      a.config.cardinality === b.config.cardinality &&
      a.checkboxLabel === b.checkboxLabel &&
      a.checkboxChecked === b.checkboxChecked &&
      a.openableUrl === b.openableUrl &&
      a.valueNodes.length === b.valueNodes.length &&
      a.valueNodes.every((node, i) => sameAddress(node, b.valueNodes[i])) &&
      a.optionItems.length === b.optionItems.length &&
      a.optionItems.every((item, i) => item.id === b.optionItems[i]!.id && item.label === b.optionItems[i]!.label),
  );
  const placeholder = fieldPlaceholderText(config, context, t);
  const hasValues = valueNodes.length > 0;

  const addEmptyValue = () => {
    const created = replica.execute(create, tupleAddress);
    if (created !== undefined) {
      const targetPath = pathKeyOf(extendPath(tuplePath, stableAddressKey(replica, created)));
      pane.directFocus(created, 0, undefined, targetPath);
    }
  };

  // Matches the reference `d0 -> sdt`: Checkbox renders an interactive checkbox outside search expressions,
  // and falls back to the options picker (Yes / No / SET / NOT SET / DEFINED / NOT DEFINED) inside search queries.
  if (config.dataType === "checkbox" && context !== "search") {
    return (
      <Flex align="center">
        <Checkbox
          aria-label={checkboxLabel}
          checked={checkboxChecked}
          disabled={closing}
          onCheckedChange={() => void replica.execute(toggleCheckboxField, tupleAddress)}
          size="sm"
        />
      </Flex>
    );
  }

  const inlineValueList = (
    <Box flexGrow="1" minWidth="0">
      <NodeView
        defaultCollapseTopLevel={context === "table"}
        forceViewType="outline"
        inFieldValue
        inSearchExpression={context === "search"}
        inTableCell={context === "table"}
        inset="inline"
        node={tupleAddress}
        nodePath={tuplePath}
        showPlaceholder={false}
      />
    </Box>
  );

  const isOptionsPicker =
    config.dataType === "options" ||
    config.dataType === "instance" ||
    (config.dataType === "checkbox" && context === "search");

  if (isOptionsPicker) {
    const applyPickedOption = (optionId: NodeId) => {
      if (config.cardinality === "list" && hasValues && context !== "search") {
        if (!valueNodes.some((node) => sameAddress(node, optionId))) {
          replica.execute(
            insertReference,
            { workspace: replica.id, node: optionId },
            { kind: "insert", parent: tupleAddress },
          );
        }
        return;
      }
      replica.execute(replaceFieldValue, tupleAddress, optionId);
    };

    const searchPredicates: readonly Readonly<{ id: NodeId; label: string }>[] =
      optionsOpen && context === "search"
        ? [
            { id: replica.system.searchSet, label: t("liveSearch.predicateSet") },
            { id: replica.system.searchNotSet, label: t("liveSearch.predicateNotSet") },
            { id: replica.system.searchDefined, label: t("liveSearch.predicateDefined") },
            { id: replica.system.searchNotDefined, label: t("liveSearch.predicateNotDefined") },
          ]
        : [];

    const menuItems = !optionsOpen ? null : (
      <>
        {searchPredicates.map((item) => (
          <DropdownMenu.Item key={item.id} onSelect={() => applyPickedOption(item.id)}>
            {item.label}
          </DropdownMenu.Item>
        ))}
        {searchPredicates.length > 0 && optionItems.length > 0 && <DropdownMenu.Separator />}
        {optionItems.length === 0 && searchPredicates.length === 0 ? (
          <DropdownMenu.Item disabled>
            <Text size="label" tone="muted">
              {t("field.noOptions")}
            </Text>
          </DropdownMenu.Item>
        ) : (
          optionItems.map((option) => (
            <DropdownMenu.Item key={addressKey(option.id)} onSelect={() => applyPickedOption(option.id)}>
              {option.label}
            </DropdownMenu.Item>
          ))
        )}
        {config.dataType === "options" && context !== "search" && (
          <>
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={addEmptyValue}>
              <Icon glyph={Plus} size="xs" />
              {t("field.addValue")}
            </DropdownMenu.Item>
          </>
        )}
      </>
    );

    if (!hasValues) {
      return (
        <DropdownMenu.Root onOpenChange={setOptionsOpen} open={optionsOpen}>
          <DropdownMenu.Trigger>
            <Button disabled={closing} size="sm" variant="ghost">
              <Text size="label" tone="subtle">
                {placeholder}
              </Text>
              <Icon glyph={ChevronDown} size="xs" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start">{menuItems}</DropdownMenu.Content>
        </DropdownMenu.Root>
      );
    }

    return (
      <Flex align="start" gap="1">
        {inlineValueList}
        <DropdownMenu.Root onOpenChange={setOptionsOpen} open={optionsOpen}>
          <DropdownMenu.Trigger>
            <IconButton aria-label={t("view.tablePickOption")} disabled={closing} size="sm" variant="ghost">
              <Icon glyph={ChevronDown} size="xs" />
            </IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end">{menuItems}</DropdownMenu.Content>
        </DropdownMenu.Root>
      </Flex>
    );
  }

  if (config.dataType === "date") {
    const datePopover = (
      <FieldDatePopover
        closing={closing}
        hasValues={hasValues}
        placeholder={placeholder}
        replica={replica}
        tupleAddress={tupleAddress}
      />
    );
    return hasValues ? (
      <Flex align="start" gap="1">
        {inlineValueList}
        {datePopover}
      </Flex>
    ) : (
      datePopover
    );
  }

  if (!hasValues) {
    return (
      <Outline.Root inset="inline">
        <Outline.Placeholder disabled={closing} label={placeholder} onActivate={addEmptyValue} />
      </Outline.Root>
    );
  }

  const canAddExtraValue =
    config.cardinality === "list" && context !== "search" && !closing && !isProjected(tupleAddress);

  return (
    <Flex align="start" gap="1">
      {inlineValueList}
      {openableUrl !== undefined && (
        <Tooltip content={t("field.openUrl")}>
          <IconButton
            aria-label={t("field.openUrl")}
            onClick={() => void window.open(openableUrl, "_blank", "noopener,noreferrer")}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={ExternalLink} size="xs" />
          </IconButton>
        </Tooltip>
      )}
      {canAddExtraValue && (
        <Tooltip content={t("field.addValue")}>
          <IconButton aria-label={t("field.addValue")} onClick={addEmptyValue} size="sm" variant="ghost">
            <Icon glyph={Plus} size="xs" />
          </IconButton>
        </Tooltip>
      )}
    </Flex>
  );
}
