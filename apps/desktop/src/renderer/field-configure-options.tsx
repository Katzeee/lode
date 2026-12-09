// Purpose: Renders the Options-type field configuration section (pre-determined options, option sources, and auto-collected values).

import { useState } from "react";
import {
  addressKey,
  addFieldOption,
  addFieldOptionSource,
  configureField,
  isProjected,
  sameAddress,
  type FieldConfig,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Card, Chip, DropdownMenu, Flex, Heading, Icon, Separator, Switch, Text, TextField } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText, stableAddressKey } from "./workspace-helpers.ts";

type FieldConfigureOptionsSectionProps = Readonly<{
  replica: Workspace;
  field: NodeAddress;
  config: FieldConfig;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function FieldConfigureOptionsSection({
  replica,
  field,
  config,
  closing,
  onOpenNode,
}: FieldConfigureOptionsSectionProps) {
  const { t } = useI18n();
  const [newOptionName, setNewOptionName] = useState("");

  const { optionsContainer, optionSourcesContainer, autoCollectedValues, eligibleSources } =
    useWorkspaceRead(replica, () => {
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
        optionsContainer: nextOptions,
        optionSourcesContainer: nextSources,
        autoCollectedValues: replica.readAutoCollectedFieldValues(field).map((id) => ({
          id,
          label: plainText(replica.readNodeHeader(id).name).trim() || t("nav.untitled"),
        })),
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
    }, [addressKey(field), t]);

  const handleAddOption = () => {
    const trimmed = newOptionName.trim();
    if (trimmed !== "" && replica.execute(addFieldOption, field, trimmed) !== undefined) {
      setNewOptionName("");
    }
  };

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
      <Flex direction="column" gap="2">
        <Flex align="center" gap="3" justify="between">
          <Heading as="h3" size="label">
            {t("field.autocollect", autoCollectedValues.length)}
          </Heading>
          <Switch
            aria-label={t("field.autocollect", autoCollectedValues.length)}
            checked={config.autocollect}
            disabled={closing}
            onCheckedChange={(checked) => void replica.execute(configureField, field, { autocollect: checked })}
          />
        </Flex>
        {config.autocollect &&
          (autoCollectedValues.length > 0 ? (
            <Flex align="center" gap="1" wrap="wrap">
              {autoCollectedValues.map((item) => (
                <Chip disabled={closing} inline key={item.id} onSelect={() => onOpenNode(item.id)}>
                  {item.label}
                </Chip>
              ))}
            </Flex>
          ) : (
            <Text size="caption" tone="muted">
              {t("field.autocollectEmpty")}
            </Text>
          ))}
      </Flex>
    </>
  );
}
