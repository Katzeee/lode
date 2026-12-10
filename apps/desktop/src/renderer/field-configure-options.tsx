// Purpose: Renders the Options-type field configuration sections (pre-determined options outline, searchable option sources picker, and scrollable reference-list autocollected values).

import {
  addressKey,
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
import { Button, Icon, List, Outline, PickerPopover, Switch, Text, type SuggestionItem } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { nodeIconFor } from "./node-line.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { resolveRowBulletHues } from "./supertag-hue.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText, stableAddressKey } from "./workspace-helpers.ts";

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
          .map((row): SuggestionItem => ({
            id: row.node as NodeId,
            label: plainText(row.name).trim() || t("nav.untitled"),
          })),
      };
    }, [addressKey(field), t]);

  const visibleCollected = autoCollectedValues.slice(0, AUTOCOLLECT_DISPLAY_CAP);

  return (
    <>
      {optionsContainer !== undefined && (
        <List.Section title={t("field.predeterminedOptions")}>
          <List.Content>
            <NodeView
              forceViewType="outline"
              inset="inline"
              isTemplateOrConfig
              node={optionsContainer}
              nodePath={[stableAddressKey(replica, field), stableAddressKey(replica, optionsContainer)]}
              title={t("field.predeterminedOptions")}
            />
          </List.Content>
        </List.Section>
      )}

      <List.Section>
        <List.Item
          control={
            <PickerPopover
              align="end"
              emptyLabel={t("field.noOptionSources")}
              items={eligibleSources}
              label={t("field.addOptionSource")}
              onSelect={(item) => void replica.execute(addFieldOptionSource, field, item.id as NodeId)}
              placeholder={t("field.searchSourcesPlaceholder")}
              trigger={
                <Button disabled={closing} size="sm" variant="secondary">
                  <Icon glyph={Plus} size="xs" />
                  {t("field.addOptionSource")}
                </Button>
              }
            />
          }
        >
          {t("field.optionSources")}
        </List.Item>
        {optionSourcesContainer !== undefined && (
          <List.Content>
            <NodeView
              forceViewType="outline"
              inset="inline"
              isTemplateOrConfig
              node={optionSourcesContainer}
              nodePath={[stableAddressKey(replica, field), stableAddressKey(replica, optionSourcesContainer)]}
              title={t("field.optionSources")}
            />
          </List.Content>
        )}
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
              <Outline.Root inset="inline" label={t("field.autocollect", autoCollectedValues.length)}>
                {visibleCollected.map((item) => (
                  <Outline.Item
                    bulletLabel={t("outline.openReference")}
                    content={item.label}
                    hues={resolveRowBulletHues(item.id, item.header)}
                    icon={nodeIconFor(item.header)}
                    key={item.id}
                    onBulletClick={() => onOpenNode(item.id)}
                    reference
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
