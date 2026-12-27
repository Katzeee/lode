// Purpose: Renders the bidirectional Done-state field mapping editor inside Configure Supertag using unified Cairn pickers.

import type { DoneMappingRule, EffectiveDoneMapping, NodeAddress, NodeId } from "@lode/core/client";
import type { EditorPickerNodeData } from "@lode/daemon/editor-contract";
import { Button, DropdownMenu, Flex, Icon, IconButton, PickerPopover, Text } from "@cairn/ui";
import { ChevronDown, Plus, Trash2, X } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { buildNodePickerItem, renderNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import { plainText } from "./workspace-helpers.ts";

type RuleListProps = Readonly<{
  title: string;
  rules: readonly DoneMappingRule[];
  candidateFieldItems: readonly EditorPickerNodeData[];
  fieldOptionItemsByField: Readonly<Record<string, readonly EditorPickerNodeData[]>>;
  closing: boolean;
  onChange: (next: readonly DoneMappingRule[]) => void;
}>;

function MappingRuleList({
  title,
  rules,
  candidateFieldItems,
  fieldOptionItemsByField,
  closing,
  onChange,
}: RuleListProps) {
  const { t } = useI18n();

  const candidateFields = candidateFieldItems.filter(
    (entry): entry is EditorPickerNodeData & { node: NodeId } => typeof entry.node === "string",
  );
  const labelMap = new Map<string, string>();
  for (const entry of candidateFields) {
    labelMap.set(entry.node, plainText(entry.header.name).trim() || t("nav.untitled"));
  }
  for (const opts of Object.values(fieldOptionItemsByField)) {
    for (const opt of opts) {
      if (typeof opt.node === "string") {
        labelMap.set(opt.node, plainText(opt.header.name).trim() || t("nav.untitled"));
      }
    }
  }
  const labelOf = (node: NodeId): string => labelMap.get(node) ?? t("nav.untitled");
  const optionsOf = (field: NodeId): readonly (EditorPickerNodeData & { node: NodeId })[] =>
    (fieldOptionItemsByField[field] ?? []).filter(
      (entry): entry is EditorPickerNodeData & { node: NodeId } => typeof entry.node === "string",
    );

  const usedFields = new Set(rules.map((rule) => rule.field));
  const unusedFields = candidateFields.filter((entry) => !usedFields.has(entry.node));

  const addRule = () => {
    const fieldEntry = unusedFields[0];
    if (fieldEntry === undefined) {
      return;
    }
    const field = fieldEntry.node;
    const opts = optionsOf(field);
    const nextRule: DoneMappingRule =
      opts[0] !== undefined ? { field, action: "setValues", values: [opts[0].node] } : { field, action: "clear" };
    onChange([...rules, nextRule]);
  };

  const updateRule = (index: number, nextRule: DoneMappingRule) => {
    onChange(rules.map((rule, i) => (i === index ? nextRule : rule)));
  };

  const removeRule = (index: number) => {
    onChange(rules.filter((_, i) => i !== index));
  };

  return (
    <Flex direction="column" gap="2">
      <Flex align="center" justify="between">
        <Text size="label" tone="muted" weight="medium">
          {title}
        </Text>
        <Button disabled={closing || unusedFields.length === 0} onClick={addRule} size="sm" variant="ghost">
          <Icon glyph={Plus} size="xs" />
          {t("configure.addRule")}
        </Button>
      </Flex>
      {rules.map((rule, index) => {
        const opts = optionsOf(rule.field);
        const selectedValue = rule.action === "setValues" ? rule.values[0] : undefined;
        const fieldItems: readonly NodePickerSuggestionItem[] = candidateFields
          .filter((entry) => entry.node === rule.field || !usedFields.has(entry.node))
          .map((entry) => buildNodePickerItem(entry, t, { selected: entry.node === rule.field }));
        const optionItems: readonly NodePickerSuggestionItem[] = opts.map((opt) =>
          buildNodePickerItem(opt, t, { selected: opt.node === selectedValue }),
        );

        return (
          <Flex align="center" gap="1" key={rule.field} wrap="wrap">
            <PickerPopover
              align="start"
              items={fieldItems}
              label={t("configure.selectField")}
              onSelect={(item) => {
                const field = item.id as NodeId;
                const fieldOpts = optionsOf(field);
                updateRule(
                  index,
                  rule.action === "setValues" && fieldOpts[0] !== undefined
                    ? { field, action: "setValues", values: [fieldOpts[0].node] }
                    : { field, action: "clear" },
                );
              }}
              placeholder={t("configure.selectField")}
              renderItem={renderNodePickerItem}
              trigger={
                <Button disabled={closing} size="sm" variant="secondary">
                  {labelOf(rule.field)}
                  <Icon glyph={ChevronDown} size="xs" />
                </Button>
              }
            />

            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button disabled={closing} size="sm" variant="ghost">
                  {rule.action === "clear" ? t("configure.actionClearField") : t("configure.actionSetValue")}
                  <Icon glyph={ChevronDown} size="xs" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start">
                <DropdownMenu.Item
                  disabled={opts.length === 0}
                  onSelect={() => {
                    if (opts[0] !== undefined) {
                      updateRule(index, { field: rule.field, action: "setValues", values: [opts[0].node] });
                    }
                  }}
                >
                  {t("configure.actionSetValue")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => updateRule(index, { field: rule.field, action: "clear" })}>
                  {t("configure.actionClearField")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>

            {rule.action === "setValues" && (
              <PickerPopover
                align="start"
                emptyLabel={t("field.noOptions")}
                items={optionItems}
                label={t("configure.selectValue")}
                onSelect={(item) =>
                  updateRule(index, { field: rule.field, action: "setValues", values: [item.id as NodeId] })
                }
                placeholder={t("configure.selectValue")}
                renderItem={renderNodePickerItem}
                trigger={
                  <Button disabled={closing || opts.length === 0} size="sm" variant="secondary">
                    {selectedValue === undefined ? t("configure.selectValue") : labelOf(selectedValue)}
                    <Icon glyph={ChevronDown} size="xs" />
                  </Button>
                }
              />
            )}

            <IconButton
              aria-label={t("configure.removeRule")}
              disabled={closing}
              onClick={() => removeRule(index)}
              size="sm"
              variant="ghost"
            >
              <Icon glyph={Trash2} size="xs" />
            </IconButton>
          </Flex>
        );
      })}
    </Flex>
  );
}

type DoneMappingEditorProps = Readonly<{
  replica: EditorWorkspace;
  supertag: NodeAddress;
  mapping: EffectiveDoneMapping;
  candidateFieldItems: readonly EditorPickerNodeData[];
  fieldOptionItemsByField: Readonly<Record<string, readonly EditorPickerNodeData[]>>;
  closing: boolean;
}>;

export function DoneMappingEditor({
  replica,
  supertag,
  mapping,
  candidateFieldItems,
  fieldOptionItemsByField,
  closing,
}: DoneMappingEditorProps) {
  const { t } = useI18n();
  const hasAny = mapping.checked.length > 0 || mapping.unchecked.length > 0;

  return (
    <Flex direction="column" gap="3">
      <MappingRuleList
        candidateFieldItems={candidateFieldItems}
        closing={closing}
        fieldOptionItemsByField={fieldOptionItemsByField}
        onChange={(checked) => {
          void replica.dispatch({
            kind: "setDoneStateMapping",
            supertag,
            checked,
            unchecked: mapping.unchecked,
          });
        }}
        rules={mapping.checked}
        title={t("configure.mapCheckedTo")}
      />
      <MappingRuleList
        candidateFieldItems={candidateFieldItems}
        closing={closing}
        fieldOptionItemsByField={fieldOptionItemsByField}
        onChange={(unchecked) => {
          void replica.dispatch({
            kind: "setDoneStateMapping",
            supertag,
            checked: mapping.checked,
            unchecked,
          });
        }}
        rules={mapping.unchecked}
        title={t("configure.mapUncheckedTo")}
      />
      {hasAny && (
        <Flex justify="start">
          <Button
            disabled={closing}
            onClick={() => void replica.dispatch({ kind: "clearDoneStateMapping", supertag })}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={X} size="xs" />
            {t("configure.clearMapping")}
          </Button>
        </Flex>
      )}
    </Flex>
  );
}
