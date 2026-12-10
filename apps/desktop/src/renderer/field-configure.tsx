// Purpose: Renders the Configure Field page using uniform Cairn settings sections, inline type controls, usage summary, and lifecycle actions.

import type { ReactNode } from "react";
import {
  addressKey,
  configureField,
  deleteFromOwner,
  FIELD_DATA_TYPES,
  FIELD_HIDE_RULES,
  isProjected,
  makeFieldDiscoverable,
  type FieldDataType,
  type FieldHideRule,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import {
  Button,
  Chip,
  Flex,
  Icon,
  List,
  Page,
  SegmentedControl,
  Select,
  Switch,
  toast,
  type BreadcrumbItem,
} from "@cairn/ui";
import { Trash2, Upload } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { PageHeaderTarget } from "./commands/types.ts";
import { FieldConfigureOptionsSection } from "./field-configure-options.tsx";
import { FieldConfigureTypeOptions } from "./field-configure-type-options.tsx";
import { fieldDataTypeLabel, fieldHideRuleLabel } from "./field-helpers.ts";
import { OutlinePageBar } from "./outline-header.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { usePageCommandContext } from "./use-page-command-context.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

type FieldConfigPageProps = Readonly<{
  replica: Workspace;
  field: NodeAddress;
  title: string;
  breadcrumbs: readonly BreadcrumbItem[];
  banner?: ReactNode;
  closing: boolean;
  onHistory: (action: "undo" | "redo") => void;
  onOpenNode: (node: NodeAddress) => void;
  onPasteReferenceInRoot: () => void;
  onDeleted: () => void;
}>;

export function FieldConfigPage({
  replica,
  field,
  title,
  breadcrumbs,
  banner,
  closing,
  onHistory,
  onOpenNode,
  onPasteReferenceInRoot,
  onDeleted,
}: FieldConfigPageProps) {
  const { t } = useI18n();
  const { header, config, usage } = useWorkspaceRead(
    replica,
    () => ({
      header: replica.readNodeHeader(field),
      config: replica.readFieldConfig(field),
      usage: replica.readFieldUsage(field),
    }),
    [addressKey(field)],
  );

  const headerTarget: PageHeaderTarget = {
    kind: "page-header",
    node: field,
    title,
    offersChildInput: false,
    isSchemaRoot: false,
    onPasteInRoot: onPasteReferenceInRoot,
  };
  usePageCommandContext(true, headerTarget, undefined);

  const handleMakeDiscoverable = () => {
    if (replica.execute(makeFieldDiscoverable, field)) {
      toast({ title: t("field.discoverableDone"), tone: "success" });
    }
  };

  const handleDelete = () => {
    if (!isProjected(field) && replica.execute(deleteFromOwner, field)) {
      onDeleted();
    }
  };

  return (
    <Page.Root width="reading">
      <OutlinePageBar
        banner={banner}
        breadcrumbs={breadcrumbs}
        closing={closing}
        offersChildInput={false}
        onHistory={onHistory}
        onOpenNode={onOpenNode}
        onPasteReferenceInRoot={onPasteReferenceInRoot}
        replica={replica}
        root={field}
        title={title}
      />
      <Page.Content>
        <Flex direction="column" gap="5">
          <List.Section>
            <List.Item
              control={
                <Select.Root
                  disabled={closing}
                  onValueChange={(next) => {
                    if (FIELD_DATA_TYPES.includes(next as FieldDataType)) {
                      replica.execute(configureField, field, { dataType: next as FieldDataType });
                    }
                  }}
                  size="sm"
                  value={config.dataType}
                >
                  <Select.Trigger aria-label={t("field.typeLabel")} />
                  <Select.Content>
                    {FIELD_DATA_TYPES.map((dt) => (
                      <Select.Item key={dt} value={dt}>
                        {fieldDataTypeLabel(dt, t)}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
              }
            >
              {t("field.typeLabel")}
            </List.Item>

            {config.dataType !== "checkbox" && (
              <List.Item
                control={
                  <SegmentedControl.Root
                    aria-label={t("field.cardinalityLabel")}
                    disabled={closing}
                    onValueChange={(next) => {
                      if (next === "single" || next === "list") {
                        replica.execute(configureField, field, { cardinality: next });
                      }
                    }}
                    size="sm"
                    value={config.cardinality}
                  >
                    <SegmentedControl.Item value="single">{t("field.cardinalitySingle")}</SegmentedControl.Item>
                    <SegmentedControl.Item value="list">{t("field.cardinalityList")}</SegmentedControl.Item>
                  </SegmentedControl.Root>
                }
              >
                {t("field.cardinalityLabel")}
              </List.Item>
            )}

            <FieldConfigureTypeOptions closing={closing} config={config} field={field} replica={replica} />
          </List.Section>

          {config.dataType === "options" && (
            <FieldConfigureOptionsSection
              closing={closing}
              config={config}
              field={field}
              onOpenNode={onOpenNode}
              replica={replica}
            />
          )}

          <List.Section>
            {config.dataType !== "checkbox" && (
              <List.Item
                control={
                  <Switch
                    aria-label={t("field.required")}
                    checked={config.required}
                    disabled={closing}
                    onCheckedChange={(checked) => void replica.execute(configureField, field, { required: checked })}
                  />
                }
              >
                {t("field.required")}
              </List.Item>
            )}

            <List.Item
              control={
                <Select.Root
                  disabled={closing}
                  onValueChange={(next) => {
                    if (FIELD_HIDE_RULES.includes(next as FieldHideRule)) {
                      replica.execute(configureField, field, { hideField: next as FieldHideRule });
                    }
                  }}
                  size="sm"
                  value={config.hideField}
                >
                  <Select.Trigger aria-label={t("field.hideFieldLabel")} />
                  <Select.Content>
                    {FIELD_HIDE_RULES.map((rule) => (
                      <Select.Item key={rule} value={rule}>
                        {fieldHideRuleLabel(rule, t)}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select.Root>
              }
            >
              {t("field.hideFieldLabel")}
            </List.Item>
          </List.Section>

          <List.Section>
            <List.Item trailing={t("field.usageSummary", usage.nodeCount, usage.supertags.length)}>
              {t("field.usedIn")}
            </List.Item>
            {usage.supertags.length > 0 && (
              <List.Content>
                <Flex align="center" gap="1" wrap="wrap">
                  {usage.supertags.map((supertagId) => {
                    const tagName = plainText(replica.readNodeHeader(supertagId).name).trim() || t("nav.untitled");
                    return (
                      <Chip
                        disabled={closing}
                        hue={supertagHue(supertagId, tagName)}
                        inline
                        key={supertagId}
                        onSelect={() => onOpenNode(supertagId)}
                        prefix="#"
                      >
                        {tagName}
                      </Chip>
                    );
                  })}
                </Flex>
              </List.Content>
            )}
          </List.Section>

          {(header.canMakeDiscoverable || !isProjected(field)) && (
            <List.Section>
              {header.canMakeDiscoverable && (
                <List.Item
                  disabled={closing}
                  trailing={
                    <Button disabled={closing} onClick={handleMakeDiscoverable} size="sm" variant="secondary">
                      <Icon glyph={Upload} size="xs" />
                      {t("field.makeDiscoverable")}
                    </Button>
                  }
                >
                  {t("field.makeDiscoverable")}
                </List.Item>
              )}
              {!isProjected(field) && (
                <List.Item
                  disabled={closing}
                  trailing={
                    <Button disabled={closing} onClick={handleDelete} size="sm" variant="destructive">
                      <Icon glyph={Trash2} size="xs" />
                      {t("field.delete")}
                    </Button>
                  }
                >
                  {t("field.delete")}
                </List.Item>
              )}
            </List.Section>
          )}
        </Flex>
      </Page.Content>
    </Page.Root>
  );
}
