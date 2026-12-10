// Purpose: Renders the bidirectional Done-state field mapping editor inside Configure Supertag using unified Cairn pickers.

import {
  clearDoneStateMapping,
  isProjected,
  setDoneStateMapping,
  type DoneMappingRule,
  type EffectiveDoneMapping,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, DropdownMenu, Flex, Icon, IconButton, PickerPopover, Text } from "@cairn/ui";
import { ChevronDown, Plus, Trash2, X } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { buildNodePickerItem, renderNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import { plainText } from "./workspace-helpers.ts";

type RuleListProps = Readonly<{
  title: string;
  replica: Workspace;
  rules: readonly DoneMappingRule[];
  candidateFields: readonly NodeId[];
  closing: boolean;
  onChange: (next: readonly DoneMappingRule[]) => void;
}>;

function MappingRuleList({ title, replica, rules, candidateFields, closing, onChange }: RuleListProps) {
  const { t } = useI18n();

  const labelOf = (node: NodeId): string => plainText(replica.readNodeHeader(node).name).trim() || t("nav.untitled");
  const optionsOf = (field: NodeId): NodeId[] => {
    const fieldOptions = replica.readFieldOptions(field);
    return fieldOptions.length > 0
      ? fieldOptions
      : replica
          .readOutline(field)
          .rows.filter((row) => row.kind !== "tuple" && !isProjected(row.node))
          .map((row) => row.node as NodeId);
  };

  const usedFields = new Set(rules.map((rule) => rule.field));
  const unusedFields = candidateFields.filter((field) => !usedFields.has(field));

  const addRule = () => {
    const field = unusedFields[0];
    if (field === undefined) {
      return;
    }
    const opts = optionsOf(field);
    const nextRule: DoneMappingRule =
      opts[0] !== undefined ? { field, action: "setValues", values: [opts[0]] } : { field, action: "clear" };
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
          .filter((field) => field === rule.field || !usedFields.has(field))
          .map((field) => buildNodePickerItem(replica, field, t, { selected: field === rule.field }));
        const optionItems: readonly NodePickerSuggestionItem[] = opts.map((opt) =>
          buildNodePickerItem(replica, opt, t, { selected: opt === selectedValue }),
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
                    ? { field, action: "setValues", values: [fieldOpts[0]] }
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
                      updateRule(index, { field: rule.field, action: "setValues", values: [opts[0]] });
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
  replica: Workspace;
  supertag: NodeAddress;
  mapping: EffectiveDoneMapping;
  candidateFields: readonly NodeId[];
  closing: boolean;
}>;

export function DoneMappingEditor({ replica, supertag, mapping, candidateFields, closing }: DoneMappingEditorProps) {
  const { t } = useI18n();
  const hasAny = mapping.checked.length > 0 || mapping.unchecked.length > 0;

  return (
    <Flex direction="column" gap="3">
      <MappingRuleList
        candidateFields={candidateFields}
        closing={closing}
        onChange={(checked) => {
          replica.execute(setDoneStateMapping, supertag, { checked, unchecked: mapping.unchecked });
        }}
        replica={replica}
        rules={mapping.checked}
        title={t("configure.mapCheckedTo")}
      />
      <MappingRuleList
        candidateFields={candidateFields}
        closing={closing}
        onChange={(unchecked) => {
          replica.execute(setDoneStateMapping, supertag, { checked: mapping.checked, unchecked });
        }}
        replica={replica}
        rules={mapping.unchecked}
        title={t("configure.mapUncheckedTo")}
      />
      {hasAny && (
        <Flex justify="start">
          <Button
            disabled={closing}
            onClick={() => void replica.execute(clearDoneStateMapping, supertag)}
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
