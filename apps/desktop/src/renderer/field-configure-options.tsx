// Purpose: Renders the Options-type field configuration sections (pre-determined options Outliner, Node-first option sources picker, and tagged reference-list autocollected values).

import { useState } from "react";
import type { NodeAddress, NodeHeader, NodeId } from "@lode/core/client";
import type { EditorFieldConfigureData } from "@lode/daemon/editor-contract";
import { Button, Flex, Icon, List, Outline, PickerPopover, Switch, Text } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { nodeIconFor } from "./node-line.tsx";
import { buildNodePickerItem, renderNodePickerItem, type NodePickerSuggestionItem } from "./node-picker-item.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { resolveRowBulletHues } from "./supertag-hue.ts";
import { TagChips } from "./tag-chips.tsx";
import { extendPath, pathKeyOf, plainText } from "./workspace-helpers.ts";

const AUTOCOLLECT_DISPLAY_CAP = 100;

type FieldConfigureOptionsSectionProps = Readonly<{
  replica: EditorWorkspace;
  field: NodeAddress;
  data: EditorFieldConfigureData;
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
  data,
  closing,
  onOpenNode,
}: FieldConfigureOptionsSectionProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);

  const { config, fieldKey, optionsContainer, optionsContainerKey, optionSourcesContainer, optionSourcesContainerKey } =
    data;
  const autoCollectedValues: AutoCollectedItem[] = data.autoCollected.map(({ node, header }) => ({
    id: node,
    header,
    label: plainText(header.name).trim() || t("nav.untitled"),
  }));
  const eligibleSources: NodePickerSuggestionItem[] = data.eligibleSourceItems.map((entry) =>
    buildNodePickerItem(entry, t, { showPath: true }),
  );
  const visibleCollected = autoCollectedValues.slice(0, AUTOCOLLECT_DISPLAY_CAP);

  const handleAddOption = () => {
    void replica.dispatch({ kind: "addFieldOption", fieldAddress: field, name: "" }).then((created) => {
      if (created === undefined || created.optionsContainerKey === undefined) {
        return;
      }
      const basePath = [fieldKey, created.optionsContainerKey];
      const targetPath = pathKeyOf(extendPath(basePath, created.key));
      pane.directFocus(created.node, 0, undefined, targetPath);
    });
  };

  return (
    <>
      <List.Section title={t("field.predeterminedOptions")}>
        <List.Content>
          <Flex direction="column" gap="2">
            {optionsContainer !== undefined && optionsContainerKey !== undefined ? (
              <NodeView
                forceViewType="outline"
                isTemplateOrConfig
                node={optionsContainer}
                nodePath={[fieldKey, optionsContainerKey]}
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
            {optionSourcesContainer !== undefined && optionSourcesContainerKey !== undefined ? (
              <NodeView
                forceViewType="outline"
                isTemplateOrConfig
                node={optionSourcesContainer}
                nodePath={[fieldKey, optionSourcesContainerKey]}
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
                onSelect={(item) =>
                  void replica.dispatch({
                    kind: "addFieldOptionSource",
                    fieldAddress: field,
                    source: item.id as NodeId,
                  })
                }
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
              onCheckedChange={(checked) =>
                void replica.dispatch({ kind: "configureField", fieldAddress: field, patch: { autocollect: checked } })
              }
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
