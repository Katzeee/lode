// Purpose: Renders the 2nd-level Configure Field page (field type, type-specific configuration, required/hide rules, usage summary, make discoverable, and delete).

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
  Badge,
  Button,
  Card,
  Chip,
  Flex,
  Heading,
  Icon,
  Page,
  SegmentedControl,
  Select,
  Separator,
  Switch,
  Text,
  toast,
  type BreadcrumbItem,
} from "@cairn/ui";
import { Trash2, Upload } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { PageHeaderTarget } from "./commands/types.ts";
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
  onBack: () => void;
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
  onBack,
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
  const fieldName = plainText(header.name).trim() || t("nav.untitled");

  const headerTarget: PageHeaderTarget = {
    kind: "page-header",
    node: field,
    title,
    offersChildInput: false,
    isSchemaRoot: false,
    onPasteInRoot: onPasteReferenceInRoot,
  };
  usePageCommandContext(true, headerTarget, undefined);

  const configureBreadcrumbs: readonly BreadcrumbItem[] = [
    ...breadcrumbs,
    { label: fieldName, onSelect: onBack, current: false },
  ];

  const handleMakeDiscoverable = () => {
    if (replica.execute(makeFieldDiscoverable, field)) {
      toast({ title: t("field.discoverableDone"), tone: "success" });
    }
  };

  const handleDelete = () => {
    if (!isProjected(field) && replica.execute(deleteFromOwner, field)) {
      onBack();
    }
  };

  return (
    <Page.Root width="reading">
      <OutlinePageBar
        back={{ label: t("field.backToField", fieldName), onSelect: onBack }}
        banner={banner}
        breadcrumbs={configureBreadcrumbs}
        closing={closing}
        offersChildInput={false}
        onHistory={onHistory}
        onOpenNode={onOpenNode}
        onPasteReferenceInRoot={onPasteReferenceInRoot}
        replica={replica}
        root={field}
        title={title}
        titleActions={
          <Badge size="sm" tone="neutral">
            {t("field.configureTitle")}
          </Badge>
        }
      />
      <Page.Content>
        <Flex direction="column" gap="4">
          <Card size="md">
            <Flex direction="column" gap="4">
              <Flex align="center" gap="3" justify="between">
                <Heading as="h2" size="label">
                  {t("field.typeLabel")}
                </Heading>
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
              </Flex>

              {config.dataType !== "checkbox" && (
                <>
                  <Separator />
                  <Flex align="center" gap="3" justify="between">
                    <Heading as="h3" size="label">
                      {t("field.cardinalityLabel")}
                    </Heading>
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
                  </Flex>
                </>
              )}

              <FieldConfigureTypeOptions closing={closing} config={config} field={field} replica={replica} />
            </Flex>
          </Card>

          <Card size="md">
            <Flex direction="column" gap="4">
              {config.dataType !== "checkbox" && (
                <>
                  <Flex align="center" gap="3" justify="between">
                    <Heading as="h2" size="label">
                      {t("field.required")}
                    </Heading>
                    <Switch
                      aria-label={t("field.required")}
                      checked={config.required}
                      disabled={closing}
                      onCheckedChange={(checked) => void replica.execute(configureField, field, { required: checked })}
                    />
                  </Flex>
                  <Separator />
                </>
              )}

              <Flex align="center" gap="3" justify="between">
                <Heading as="h2" size="label">
                  {t("field.hideFieldLabel")}
                </Heading>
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
              </Flex>
            </Flex>
          </Card>

          <Card size="md">
            <Flex direction="column" gap="3">
              <Flex align="center" gap="3" justify="between">
                <Heading as="h2" size="label">
                  {t("field.usedIn")}
                </Heading>
                <Text size="caption" tone="muted">
                  {t("field.usageSummary", usage.nodeCount, usage.supertags.length)}
                </Text>
              </Flex>
              {usage.supertags.length > 0 && (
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
              )}

              <Separator />

              <Flex align="center" gap="2" justify="between" wrap="wrap">
                <Flex gap="2" wrap="wrap">
                  {header.canMakeDiscoverable && (
                    <Button disabled={closing} onClick={handleMakeDiscoverable} size="sm" variant="secondary">
                      <Icon glyph={Upload} size="xs" />
                      {t("field.makeDiscoverable")}
                    </Button>
                  )}
                </Flex>
                {!isProjected(field) && (
                  <Button disabled={closing} onClick={handleDelete} size="sm" variant="destructive">
                    <Icon glyph={Trash2} size="xs" />
                    {t("field.delete")}
                  </Button>
                )}
              </Flex>
            </Flex>
          </Card>
        </Flex>
      </Page.Content>
    </Page.Root>
  );
}
