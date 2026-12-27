// Purpose: Renders the Configure Field page using uniform Cairn settings sections, inline type controls, usage summary, and lifecycle actions.

import { useMemo, type ReactNode } from "react";
import {
  addressKey,
  DEFAULT_FIELD_CONFIG,
  FIELD_DATA_TYPES,
  FIELD_HIDE_RULES,
  isProjected,
  type FieldDataType,
  type FieldHideRule,
  type NodeAddress,
} from "@lode/core/client";
import { Button, Chip, Flex, Icon, List, Page, Select, Switch, Text, toast, type BreadcrumbItem } from "@cairn/ui";
import { Trash2, Upload } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { buildPageHeaderTarget } from "./commands/targets.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { FieldConfigureOptionsSection } from "./field-configure-options.tsx";
import { FieldConfigureTypeOptions } from "./field-configure-type-options.tsx";
import { fieldDataTypeLabel, fieldHideRuleLabel } from "./field-helpers.ts";
import { OutlinePageBar } from "./outline-header.tsx";
import { supertagHue } from "./supertag-hue.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import { usePageCommandContext } from "./use-page-command-context.ts";

type FieldConfigPageProps = Readonly<{
  replica: EditorWorkspace;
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
  const fieldKey = addressKey(field);
  const configureQuery = useMemo(() => ({ kind: "fieldConfigure", fieldAddress: field }) as const, [fieldKey]);
  const data = useEditorQuery(replica, configureQuery);

  const headerTarget = buildPageHeaderTarget({
    node: field,
    title,
    onPasteInRoot: onPasteReferenceInRoot,
  });
  usePageCommandContext(true, headerTarget, undefined);

  const config = data?.config ?? DEFAULT_FIELD_CONFIG;
  const usage = data?.usage ?? { nodeCount: 0, supertags: [] };
  const header = data?.header;

  const handleMakeDiscoverable = () => {
    void replica.dispatch({ kind: "makeFieldDiscoverable", fieldAddress: field }).then((ok) => {
      if (ok) {
        toast({ title: t("field.discoverableDone"), tone: "success" });
      }
    });
  };

  const handleDelete = () => {
    if (isProjected(field)) {
      return;
    }
    void replica.dispatch({ kind: "deleteFromOwner", node: field }).then((ok) => {
      if (ok) {
        onDeleted();
      }
    });
  };

  return (
    <Page.Root width="reading">
      <OutlinePageBar
        banner={banner}
        breadcrumbs={breadcrumbs}
        closing={closing}
        header={data?.header}
        headerTarget={headerTarget}
        onHistory={onHistory}
        onOpenNode={onOpenNode}
        replica={replica}
        root={field}
        title={title}
      />
      <Page.Content>
        <Flex direction="column" gap="5">
          <List.Section title={t("field.generalSection")}>
            <List.Item
              control={
                <Select.Root
                  disabled={closing}
                  onValueChange={(next) => {
                    if (FIELD_DATA_TYPES.includes(next as FieldDataType)) {
                      void replica.dispatch({
                        kind: "configureField",
                        fieldAddress: field,
                        patch: { dataType: next as FieldDataType },
                      });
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
                  <Switch
                    aria-label={t("field.allowMultipleValues")}
                    checked={config.cardinality === "list"}
                    disabled={closing}
                    onCheckedChange={(checked) =>
                      void replica.dispatch({
                        kind: "configureField",
                        fieldAddress: field,
                        patch: { cardinality: checked ? "list" : "single" },
                      })
                    }
                  />
                }
              >
                {t("field.allowMultipleValues")}
              </List.Item>
            )}

            <FieldConfigureTypeOptions
              closing={closing}
              config={config}
              field={field}
              publishedSupertagItems={data?.publishedSupertagItems ?? []}
              replica={replica}
              sourceSupertagName={data?.sourceSupertagName}
            />
          </List.Section>

          {config.dataType === "options" && data !== undefined && (
            <FieldConfigureOptionsSection
              closing={closing}
              data={data}
              field={field}
              onOpenNode={onOpenNode}
              replica={replica}
            />
          )}

          <List.Section title={t("field.visibilitySection")}>
            {config.dataType !== "checkbox" && (
              <List.Item
                control={
                  <Switch
                    aria-label={t("field.required")}
                    checked={config.required}
                    disabled={closing}
                    onCheckedChange={(checked) =>
                      void replica.dispatch({
                        kind: "configureField",
                        fieldAddress: field,
                        patch: { required: checked },
                      })
                    }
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
                      void replica.dispatch({
                        kind: "configureField",
                        fieldAddress: field,
                        patch: { hideField: next as FieldHideRule },
                      });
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

          <List.Section title={t("field.usedIn")}>
            <List.Content>
              <Flex direction="column" gap="2">
                <Text size="caption" tone="muted">
                  {t("field.usageSummary", usage.nodeCount, usage.supertags.length)}
                </Text>
                {usage.supertags.length > 0 && (
                  <Flex align="center" gap="1" wrap="wrap">
                    {usage.supertags.map((supertagId) => {
                      const tagName = data?.usageSupertagNames[supertagId] || t("nav.untitled");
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
                )}
              </Flex>
            </List.Content>
          </List.Section>

          {((header?.canMakeDiscoverable ?? false) || !isProjected(field)) && (
            <List.Section title={t("field.actions")}>
              <List.Content>
                <Flex align="center" gap="2" wrap="wrap">
                  {header?.canMakeDiscoverable && (
                    <Button disabled={closing} onClick={handleMakeDiscoverable} size="sm" variant="secondary">
                      <Icon glyph={Upload} size="xs" />
                      {t("field.makeDiscoverable")}
                    </Button>
                  )}
                  {!isProjected(field) && (
                    <Button disabled={closing} onClick={handleDelete} size="sm" variant="destructive">
                      <Icon glyph={Trash2} size="xs" />
                      {t("field.delete")}
                    </Button>
                  )}
                </Flex>
              </List.Content>
            </List.Section>
          )}
        </Flex>
      </Page.Content>
    </Page.Root>
  );
}
