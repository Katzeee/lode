// Purpose: Renders the Options-type field configuration sections (pre-determined options Outliner, Node-first option sources picker, and tagged reference-list autocollected values).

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
  type NodeHeader,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Button, Flex, Icon, List, Outline, PickerPopover, Switch, Text } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { nodeIconFor } from "./node-line.tsx";
import { buildNodePickerItem, renderNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { resolveRowBulletHues } from "./supertag-hue.ts";
import { TagChips } from "./tag-chips.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { extendPath, pathKeyOf, plainText, stableAddressKey } from "./workspace-helpers.ts";

const AUTOCOLLECT_DISPLAY_CAP = 100;

type FieldConfigureOptionsSectionProps = Readonly<{
  replica: Workspace;
  field: NodeAddress;
  config: FieldConfig;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

type AutoCollectedItem = Readonly<{
  id: NodeId;
  label: string;
  header: NodeHeader;
}>;

export function FieldConfigureOptionsSection({
  replica,
  field,
  config,
  closing,
  onOpenNode,
}: FieldConfigureOptionsSectionProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);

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
        autoCollectedValues: replica.readAutoCollectedFieldValues(field).map((id): AutoCollectedItem => {
          const header = replica.readNodeHeader(id);
          return {
            id,
            header,
            label: plainText(header.name).trim() || t("nav.untitled"),
          };
        }),
        eligibleSources: replica
          .readOutline(replica.system.home)
          .rows.filter(
            (row) =>
              !isProjected(row.node) &&
              row.kind !== "tuple" &&
              !sameAddress(row.node, field) &&
              !existingSourceIds.has(row.node),
          )
          .map((row): NodePickerSuggestionItem =>
            buildNodePickerItem(replica, row.node as NodeId, t, { showPath: true }),
          ),
      };
    }, [addressKey(field), t]);

  const visibleCollected = autoCollectedValues.slice(0, AUTOCOLLECT_DISPLAY_CAP);

  const handleAddOption = () => {
    const created = replica.execute(addFieldOption, field, "");
    if (created === undefined) {
      return;
    }
    const nextContainer = replica.readFieldOptionsContainer(field);
    if (nextContainer !== undefined) {
      const basePath = [stableAddressKey(replica, field), stableAddressKey(replica, nextContainer)];
      const targetPath = pathKeyOf(extendPath(basePath, stableAddressKey(replica, created)));
      pane.directFocus(created, 0, undefined, targetPath);
    }
  };

  return (
    <>
      <List.Section title={t("field.predeterminedOptions")}>
        <List.Content>
          <Flex direction="column" gap="2">
            {optionsContainer !== undefined ? (
              <NodeView
                forceViewType="outline"
                isTemplateOrConfig
                node={optionsContainer}
                nodePath={[stableAddressKey(replica, field), stableAddressKey(replica, optionsContainer)]}
                title={t("field.predeterminedOptions")}
              />
            ) : (
              <Outline.Root label={t("field.predeterminedOptions")}>
                <Outline.Placeholder disabled={closing} label={t("field.addOption")} onActivate={handleAddOption} />
              </Outline.Root>
            )}
            <Flex align="center" gap="1" wrap="wrap">
              <Button disabled={closing} onClick={handleAddOption} size="sm" variant="ghost">
                <Icon glyph={Plus} size="xs" />
                {t("field.addOption")}
              </Button>
            </Flex>
          </Flex>
        </List.Content>
      </List.Section>

      <List.Section title={t("field.optionSources")}>
        <List.Content>
          <Flex direction="column" gap="2">
            {optionSourcesContainer !== undefined ? (
              <NodeView
                forceViewType="outline"
                isTemplateOrConfig
                node={optionSourcesContainer}
                nodePath={[stableAddressKey(replica, field), stableAddressKey(replica, optionSourcesContainer)]}
                title={t("field.optionSources")}
              />
            ) : (
              <Outline.Root label={t("field.optionSources")}>
                <Outline.Placeholder
                  disabled={closing}
                  label={t("field.addOptionSource")}
                  onActivate={() => setSourcePickerOpen(true)}
                />
              </Outline.Root>
            )}
            <Flex align="center" gap="1" wrap="wrap">
              <PickerPopover
                align="start"
                emptyLabel={t("field.noOptionSources")}
                items={eligibleSources}
                label={t("field.addOptionSource")}
                onOpenChange={setSourcePickerOpen}
                onSelect={(item) => void replica.execute(addFieldOptionSource, field, item.id as NodeId)}
                open={sourcePickerOpen}
                placeholder={t("field.searchSourcesPlaceholder")}
                renderItem={renderNodePickerItem}
                size="md"
                trigger={
                  <Button disabled={closing} size="sm" variant="ghost">
                    <Icon glyph={Plus} size="xs" />
                    {t("field.addOptionSource")}
                  </Button>
                }
              />
            </Flex>
          </Flex>
        </List.Content>
      </List.Section>

      <List.Section title={t("field.autocollect", autoCollectedValues.length)}>
        <List.Item
          control={
            <Switch
              aria-label={t("field.autocollectInclude")}
              checked={config.autocollect}
              disabled={closing}
              onCheckedChange={(checked) => void replica.execute(configureField, field, { autocollect: checked })}
            />
          }
        >
          {t("field.autocollectInclude")}
        </List.Item>
        {config.autocollect &&
          (visibleCollected.length > 0 ? (
            <List.Content maxHeight="sm">
              <Outline.Root label={t("field.autocollect", autoCollectedValues.length)}>
                {visibleCollected.map((item) => (
                  <Outline.Item
                    bulletLabel={t("outline.openReference")}
                    content={item.label}
                    hues={resolveRowBulletHues(item.id, item.header)}
                    icon={nodeIconFor(item.header)}
                    key={item.id}
                    onBulletClick={() => onOpenNode(item.id)}
                    reference
                    tags={
                      item.header.tags.length > 0 ? (
                        <TagChips
                          canRemove={false}
                          closing={closing}
                          host={item.id}
                          onOpenNode={onOpenNode}
                          replica={replica}
                          tags={item.header.tags}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </Outline.Root>
            </List.Content>
          ) : (
            <List.Content>
              <Text size="label" tone="muted">
                {t("field.autocollectEmpty")}
              </Text>
            </List.Content>
          ))}
      </List.Section>
    </>
  );
}
