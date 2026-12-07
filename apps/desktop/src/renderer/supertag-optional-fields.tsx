// Purpose: Renders the Optional fields management section inside the Configure Supertag Inspector.

import { useState } from "react";
import {
  addOptionalField,
  createOptionalField,
  promoteOptionalFieldToTemplate,
  removeOptionalField,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import {
  Badge,
  Box,
  Button,
  Card,
  DropdownMenu,
  Flex,
  Icon,
  IconButton,
  List,
  Text,
  TextField,
  Tooltip,
} from "@cairn/ui";
import { ArrowUpToLine, Plus, Trash2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { collectWorkspaceFields } from "./node-view-helpers.ts";
import { plainText } from "./workspace-helpers.ts";

type OptionalFieldsSectionProps = Readonly<{
  replica: Workspace;
  supertag: NodeAddress;
  closing: boolean;
}>;

export function SupertagOptionalFieldsSection({ replica, supertag, closing }: OptionalFieldsSectionProps) {
  const { t } = useI18n();
  const [newOptionalName, setNewOptionalName] = useState("");

  const optionalFields = replica.readSupertagOptionalFields(supertag);
  const optionalFieldIds = new Set(optionalFields.map((entry) => entry.field));
  const existingFieldCandidates = collectWorkspaceFields(replica).filter((field) => !optionalFieldIds.has(field));

  const submitNewOptional = () => {
    const trimmed = newOptionalName.trim();
    if (trimmed === "") {
      return;
    }
    if (replica.execute(createOptionalField, supertag, trimmed) !== undefined) {
      setNewOptionalName("");
    }
  };

  return (
    <Flex direction="column" gap="2">
      <List.Section description={t("configure.optionalDescription")} title={t("configure.optionalTitle")}>
        {optionalFields.map((entry) => {
          const fieldName = plainText(replica.readNodeHeader(entry.field).name).trim() || t("nav.untitled");
          return (
            <List.Item
              key={entry.field}
              trailing={
                <Flex align="center" gap="1">
                  {entry.inherited ? (
                    <Badge size="sm" tone="neutral">
                      {t("configure.inheritedBadge")}
                    </Badge>
                  ) : (
                    <>
                      <Tooltip content={t("configure.promoteToTemplate")}>
                        <IconButton
                          aria-label={t("configure.promoteToTemplate")}
                          disabled={closing}
                          onClick={() => void replica.execute(promoteOptionalFieldToTemplate, supertag, entry.field)}
                          size="sm"
                          variant="ghost"
                        >
                          <Icon glyph={ArrowUpToLine} size="xs" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip content={t("configure.removeOptional")}>
                        <IconButton
                          aria-label={t("configure.removeOptional")}
                          disabled={closing}
                          onClick={() => void replica.execute(removeOptionalField, supertag, entry.field)}
                          size="sm"
                          variant="ghost"
                        >
                          <Icon glyph={Trash2} size="xs" />
                        </IconButton>
                      </Tooltip>
                    </>
                  )}
                </Flex>
              }
            >
              {fieldName}
            </List.Item>
          );
        })}
      </List.Section>
      <Card size="sm">
        <Flex direction="column" gap="2">
          <Flex align="center" gap="1">
            <Box flexGrow="1" minWidth="0">
              <TextField.Root
                aria-label={t("configure.createOptional")}
                disabled={closing}
                onChange={(event) => setNewOptionalName(event.target.value)}
                onKeyDown={(event) => {
                  if (!event.nativeEvent.isComposing && event.key === "Enter") {
                    event.preventDefault();
                    submitNewOptional();
                  }
                }}
                placeholder={t("configure.newOptionalPlaceholder")}
                size="sm"
                value={newOptionalName}
              />
            </Box>
            <Button
              disabled={closing || newOptionalName.trim() === ""}
              onClick={submitNewOptional}
              size="sm"
              variant="secondary"
            >
              {t("configure.createOptional")}
            </Button>
          </Flex>
          <Flex justify="start">
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button disabled={closing} size="sm" variant="ghost">
                  <Icon glyph={Plus} size="xs" />
                  {t("configure.addExistingField")}
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start">
                {existingFieldCandidates.length === 0 ? (
                  <DropdownMenu.Item disabled>
                    <Text size="label" tone="muted">
                      {t("configure.noExistingFields")}
                    </Text>
                  </DropdownMenu.Item>
                ) : (
                  existingFieldCandidates.map((fieldId) => (
                    <DropdownMenu.Item
                      key={fieldId}
                      onSelect={() => void replica.execute(addOptionalField, supertag, fieldId)}
                    >
                      {plainText(replica.readNodeHeader(fieldId).name).trim() || t("nav.untitled")}
                    </DropdownMenu.Item>
                  ))
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </Flex>
        </Flex>
      </Card>
    </Flex>
  );
}
