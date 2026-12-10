// Purpose: Renders inline type-specific field configuration rows (Node-first instance supertag picker, numeric bounds, and date auto-initialize) inside FieldConfigPage.

import {
  configureField,
  FIELD_AUTO_INITS,
  type FieldAutoInit,
  type FieldConfig,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Chip, Icon, List, PickerPopover, Select, TextField } from "@cairn/ui";
import { Check, ChevronDown } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { fieldAutoInitLabel } from "./field-helpers.ts";
import { buildNodePickerItem, renderNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

const NONE_SENTINEL = "__none__";

type FieldConfigureTypeOptionsProps = Readonly<{
  replica: Workspace;
  field: NodeAddress;
  config: FieldConfig;
  closing: boolean;
}>;

export function FieldConfigureTypeOptions({ replica, field, config, closing }: FieldConfigureTypeOptionsProps) {
  const { t } = useI18n();
  const publishedTags = useWorkspaceRead(
    replica,
    () => (config.dataType === "instance" ? replica.readPublishedSupertags() : []),
    [config.dataType],
  );

  const handleBoundChange = (bound: "minValue" | "maxValue", raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      replica.execute(configureField, field, { [bound]: null });
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      replica.execute(configureField, field, { [bound]: parsed });
    }
  };

  if (config.dataType === "instance") {
    const selectedTagName =
      config.sourceSupertag === undefined
        ? undefined
        : plainText(replica.readNodeHeader(config.sourceSupertag).name).trim() || t("nav.untitled");
    const items: readonly NodePickerSuggestionItem[] = [
      {
        id: NONE_SENTINEL,
        label: t("field.sourceSupertagNone"),
        trailing: config.sourceSupertag === undefined ? <Icon glyph={Check} size="xs" /> : undefined,
      },
      ...publishedTags.map((entry) =>
        buildNodePickerItem(replica, entry.node, t, {
          selected: config.sourceSupertag === entry.node,
        }),
      ),
    ];

    return (
      <List.Item
        control={
          <PickerPopover
            align="end"
            items={items}
            label={t("field.sourceSupertag")}
            onSelect={(item) => {
              replica.execute(configureField, field, {
                sourceSupertag: item.id === NONE_SENTINEL ? null : (item.id as NodeId),
              });
            }}
            placeholder={t("field.searchSupertagsPlaceholder")}
            renderItem={renderNodePickerItem}
            trigger={
              <Button disabled={closing} size="sm" variant="secondary">
                {config.sourceSupertag !== undefined && selectedTagName !== undefined ? (
                  <Chip hue={supertagHue(config.sourceSupertag, selectedTagName)} inline prefix="#">
                    {selectedTagName}
                  </Chip>
                ) : (
                  t("field.sourceSupertagNone")
                )}
                <Icon glyph={ChevronDown} size="xs" />
              </Button>
            }
          />
        }
      >
        {t("field.sourceSupertag")}
      </List.Item>
    );
  }

  if (config.dataType === "number" || config.dataType === "integer") {
    return (
      <>
        <List.Item
          control={
            <TextField.Root
              aria-label={t("field.minValue")}
              disabled={closing}
              onChange={(event) => handleBoundChange("minValue", event.target.value)}
              size="sm"
              type="number"
              value={config.minValue === undefined ? "" : String(config.minValue)}
            />
          }
        >
          {t("field.minValue")}
        </List.Item>
        <List.Item
          control={
            <TextField.Root
              aria-label={t("field.maxValue")}
              disabled={closing}
              onChange={(event) => handleBoundChange("maxValue", event.target.value)}
              size="sm"
              type="number"
              value={config.maxValue === undefined ? "" : String(config.maxValue)}
            />
          }
        >
          {t("field.maxValue")}
        </List.Item>
      </>
    );
  }

  if (config.dataType === "date") {
    return (
      <List.Item
        control={
          <Select.Root
            disabled={closing}
            onValueChange={(next) => {
              if (FIELD_AUTO_INITS.includes(next as FieldAutoInit)) {
                replica.execute(configureField, field, { autoInit: next as FieldAutoInit });
              }
            }}
            size="sm"
            value={config.autoInit}
          >
            <Select.Trigger aria-label={t("field.autoInitLabel")} />
            <Select.Content>
              {FIELD_AUTO_INITS.map((init) => (
                <Select.Item key={init} value={init}>
                  {fieldAutoInitLabel(init, t)}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        }
      >
        {t("field.autoInitLabel")}
      </List.Item>
    );
  }

  return null;
}
