// Purpose: Renders type-specific field configuration panels (options, instance supertag, numeric bounds, and date auto-initialize).

import {
  configureField,
  FIELD_AUTO_INITS,
  type FieldAutoInit,
  type FieldConfig,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Flex, Heading, Select, Separator, Text, TextField } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { FieldConfigureOptionsSection } from "./field-configure-options.tsx";
import { fieldAutoInitLabel } from "./field-helpers.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";

const NONE_SENTINEL = "__none__";

type FieldConfigureTypeOptionsProps = Readonly<{
  replica: Workspace;
  field: NodeAddress;
  config: FieldConfig;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function FieldConfigureTypeOptions({
  replica,
  field,
  config,
  closing,
  onOpenNode,
}: FieldConfigureTypeOptionsProps) {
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

  if (config.dataType === "options") {
    return (
      <FieldConfigureOptionsSection
        closing={closing}
        config={config}
        field={field}
        onOpenNode={onOpenNode}
        replica={replica}
      />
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
