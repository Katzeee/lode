// Purpose: Renders type-specific field configuration panels (options, option sources, auto-collect, instance supertag, numeric bounds, and date auto-initialize).

import { useState } from "react";
import {
  addressKey,
  addFieldOption,
  addFieldOptionSource,
  configureField,
  FIELD_AUTO_INITS,
  isProjected,
  sameAddress,
  type FieldAutoInit,
  type FieldConfig,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Card, DropdownMenu, Flex, Heading, Icon, Select, Separator, Switch, Text, TextField } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { fieldAutoInitLabel } from "./field-helpers.ts";
import { NodeView } from "./node-view-registry.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText, stableAddressKey } from "./workspace-helpers.ts";

const NONE_SENTINEL = "__none__";

type FieldConfigureTypeOptionsProps = Readonly<{
  replica: Workspace;
  field: NodeAddress;
  config: FieldConfig;
  closing: boolean;
}>;

export function FieldConfigureTypeOptions({ replica, field, config, closing }: FieldConfigureTypeOptionsProps) {
  const { t } = useI18n();
  const [newOptionName, setNewOptionName] = useState("");

  const { publishedTags, optionsContainer, optionSourcesContainer, autoCollectedCount, eligibleSources } =
    useWorkspaceRead(replica, () => {
      const nextPublished = replica.readPublishedSupertags();
      const nextOptions = replica.readFieldOptionsContainer(field);
      const nextSources = replica.readFieldOptionSourcesContainer(field);
      const existingSourceIds = new Set(
        nextSources === undefined
          ? []
          : replica
              .readOutline(nextSources)
              .rows.filter((row) => !isProjected(row.node))
              .map((row) => row.node as NodeId),
      );
      return {
        publishedTags: nextPublished,
        optionsContainer: nextOptions,
        optionSourcesContainer: nextSources,
        autoCollectedCount: config.dataType === "options" ? replica.readAutoCollectedFieldValues(field).length : 0,
        eligibleSources: replica
          .readOutline(replica.system.home)
          .rows.filter(
            (row) =>
              !isProjected(row.node) &&
              row.kind !== "tuple" &&
              !sameAddress(row.node, field) &&
              !existingSourceIds.has(row.node),
          )
          .map((row) => ({
            id: row.node as NodeId,
            label: plainText(row.name).trim() || t("nav.untitled"),
          })),
      };
    }, [addressKey(field), config.dataType, t]);

  const handleAddOption = () => {
    const trimmed = newOptionName.trim();
    if (trimmed !== "" && replica.execute(addFieldOption, field, trimmed) !== undefined) {
      setNewOptionName("");
    }
  };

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

  if (config.dataType === "options") {
    return (
      <>
        <Separator />
        <Flex direction="column" gap="2">
          <Heading as="h3" size="label">
            {t("field.predeterminedOptions")}
          </Heading>
          {optionsContainer !== undefined && (
            <Card size="sm" variant="muted">
              <NodeView
                forceViewType="outline"
                inset="inline"
                isTemplateOrConfig
                node={optionsContainer}
                nodePath={[stableAddressKey(replica, field), stableAddressKey(replica, optionsContainer)]}
                title={t("field.predeterminedOptions")}
              />
            </Card>
          )}
          <Flex gap="2">
            <TextField.Root
              aria-label={t("field.predeterminedOptions")}
              disabled={closing}
              onChange={(event) => setNewOptionName(event.target.value)}
              onKeyDown={(event) => {
                if (!event.nativeEvent.isComposing && event.key === "Enter") {
                  event.preventDefault();
                  handleAddOption();
                }
              }}
              placeholder={t("field.addOptionPlaceholder")}
              size="sm"
              value={newOptionName}
            />
            <Button
              disabled={closing || newOptionName.trim() === ""}
              onClick={handleAddOption}
              size="sm"
              variant="secondary"
            >
              <Icon glyph={Plus} size="xs" />
              {t("field.addOption")}
            </Button>
          </Flex>
        </Flex>

        <Separator />
        <Flex direction="column" gap="2">
          <Flex align="center" gap="2" justify="between">
            <Heading as="h3" size="label">
              {t("field.optionSources")}
            </Heading>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button disabled={closing} size="sm" variant="secondary">
                  <Icon glyph={Plus} size="xs" />
                  {t("field.addOptionSource")}
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end">
                {eligibleSources.length === 0 ? (
                  <DropdownMenu.Item disabled>
                    <Text size="label" tone="muted">
                      {t("field.noOptionSources")}
                    </Text>
                  </DropdownMenu.Item>
                ) : (
                  eligibleSources.map((source) => (
                    <DropdownMenu.Item
                      key={source.id}
                      onSelect={() => void replica.execute(addFieldOptionSource, field, source.id)}
                    >
                      {source.label}
                    </DropdownMenu.Item>
                  ))
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </Flex>
          {optionSourcesContainer !== undefined && (
            <Card size="sm" variant="muted">
              <NodeView
                forceViewType="outline"
                inset="inline"
                isTemplateOrConfig
                node={optionSourcesContainer}
                nodePath={[stableAddressKey(replica, field), stableAddressKey(replica, optionSourcesContainer)]}
                title={t("field.optionSources")}
              />
            </Card>
          )}
        </Flex>

        <Separator />
        <Flex align="center" gap="3" justify="between">
          <Heading as="h3" size="label">
            {t("field.autocollect", autoCollectedCount)}
          </Heading>
          <Switch
            aria-label={t("field.autocollect", autoCollectedCount)}
            checked={config.autocollect}
            disabled={closing}
            onCheckedChange={(checked) => void replica.execute(configureField, field, { autocollect: checked })}
          />
        </Flex>
      </>
    );
  }

  if (config.dataType === "instance") {
    return (
      <>
        <Separator />
        <Flex align="center" gap="3" justify="between">
          <Heading as="h3" size="label">
            {t("field.sourceSupertag")}
          </Heading>
          <Select.Root
            disabled={closing}
            onValueChange={(next) => {
              replica.execute(configureField, field, {
                sourceSupertag: next === NONE_SENTINEL ? null : (next as NodeId),
              });
            }}
            size="sm"
            value={config.sourceSupertag ?? NONE_SENTINEL}
          >
            <Select.Trigger aria-label={t("field.sourceSupertag")} />
            <Select.Content>
              <Select.Item value={NONE_SENTINEL}>{t("field.sourceSupertagNone")}</Select.Item>
              {publishedTags.map((entry) => (
                <Select.Item key={entry.node} value={entry.node}>
                  {t("outline.tag", entry.name)}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </Flex>
      </>
    );
  }

  if (config.dataType === "number" || config.dataType === "integer") {
    return (
      <>
        <Separator />
        <Flex gap="3" wrap="wrap">
          <Flex direction="column" flexGrow="1" gap="1">
            <Text size="label" tone="muted">
              {t("field.minValue")}
            </Text>
            <TextField.Root
              aria-label={t("field.minValue")}
              disabled={closing}
              onChange={(event) => handleBoundChange("minValue", event.target.value)}
              size="sm"
              type="number"
              value={config.minValue === undefined ? "" : String(config.minValue)}
            />
          </Flex>
          <Flex direction="column" flexGrow="1" gap="1">
            <Text size="label" tone="muted">
              {t("field.maxValue")}
            </Text>
            <TextField.Root
              aria-label={t("field.maxValue")}
              disabled={closing}
              onChange={(event) => handleBoundChange("maxValue", event.target.value)}
              size="sm"
              type="number"
              value={config.maxValue === undefined ? "" : String(config.maxValue)}
            />
          </Flex>
        </Flex>
      </>
    );
  }

  if (config.dataType === "date") {
    return (
      <>
        <Separator />
        <Flex align="center" gap="3" justify="between">
          <Heading as="h3" size="label">
            {t("field.autoInitLabel")}
          </Heading>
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
        </Flex>
      </>
    );
  }

  return null;
}
