// Purpose: Renders the Optional fields settings section inside Configure Supertag with searchable existing-field picker.

import { useState } from "react";
import {
  addressKey,
  addOptionalField,
  createOptionalField,
  promoteOptionalFieldToTemplate,
  removeOptionalField,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import {
  Badge,
  Box,
  Button,
  Flex,
  Icon,
  IconButton,
  List,
  PickerPopover,
  TextField,
  Tooltip,
  type SuggestionItem,
} from "@cairn/ui";
import { ArrowUpToLine, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectWorkspaceFields } from "./node-view-helpers.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { plainText } from "./workspace-helpers.ts";

type OptionalFieldsSectionProps = Readonly<{
  replica: Workspace;
  supertag: NodeAddress;
  closing: boolean;
}>;

export function SupertagOptionalFieldsSection({ replica, supertag, closing }: OptionalFieldsSectionProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const [newOptionalName, setNewOptionalName] = useState("");

  const { optionalFields, existingFieldCandidates } = useWorkspaceRead(replica, () => {
    const nextOptional = replica.readSupertagOptionalFields(supertag);
    const optionalFieldIds = new Set(nextOptional.map((entry) => entry.field));
    return {
      optionalFields: nextOptional,
      existingFieldCandidates: collectWorkspaceFields(replica)
        .filter((field) => !optionalFieldIds.has(field))
        .map((fieldId): SuggestionItem => ({
          id: fieldId,
          label: plainText(replica.readNodeHeader(fieldId).name).trim() || t("nav.untitled"),
        })),
    };
  }, [addressKey(supertag), t]);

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
    <List.Section title={t("configure.optionalTitle")}>
      {optionalFields.map((entry) => {
        const fieldName = plainText(replica.readNodeHeader(entry.field).name).trim() || t("nav.untitled");
        return (
          <List.Item
            key={entry.field}
            trailing={
              <Flex align="center" gap="1">
                <Tooltip content={t("field.configure")}>
                  <IconButton
                    aria-label={t("field.configure")}
                    disabled={closing}
                    onClick={() => pane.onOpenConfigure(entry.field)}
                    size="sm"
                    variant="ghost"
                  >
                    <Icon glyph={SlidersHorizontal} size="xs" />
                  </IconButton>
                </Tooltip>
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

      <List.Content>
        <Flex align="center" gap="2" wrap="wrap">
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
          <PickerPopover
            align="end"
            emptyLabel={t("configure.noExistingFields")}
            items={existingFieldCandidates}
            label={t("configure.addExistingField")}
            onSelect={(item) => void replica.execute(addOptionalField, supertag, item.id as NodeId)}
            placeholder={t("configure.addExistingField")}
            trigger={
              <Button disabled={closing} size="sm" variant="ghost">
                <Icon glyph={Plus} size="xs" />
                {t("configure.addExistingField")}
              </Button>
            }
          />
        </Flex>
      </List.Content>
    </List.Section>
  );
}
