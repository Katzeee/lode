// Purpose: Renders an editable field cell inside NodeTableView, supporting inline LineEditor, option picking, and optional-field insertion.

import {
  addressKey,
  create,
  deleteOccurrence,
  editLineText,
  enterReference,
  insertOptionalField,
  isProjected,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type ViewItem,
  type Workspace,
} from "@lode/core";
import { Box, Button, DropdownMenu, Flex, Icon, IconButton, Text } from "@cairn/ui";
import { ChevronDown, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { LineEditor } from "./line-editor.tsx";
import { plainText } from "./workspace-helpers.ts";

type TableFieldCellProps = Readonly<{
  replica: Workspace;
  item: ViewItem;
  fieldId: NodeId;
  closing: boolean;
}>;

export function TableFieldCell({ replica, item, fieldId, closing }: TableFieldCellProps) {
  const { t } = useI18n();
  const rows = replica.readOutline(item.address).rows;
  const tupleRow = rows.find(
    (row) => row.kind === "tuple" && row.definition !== undefined && sameAddress(row.definition, fieldId),
  );
  const fieldOptions = replica
    .readOutline(fieldId)
    .rows.filter((row) => row.kind !== "tuple" && !isProjected(row.node));

  if (tupleRow === undefined) {
    const canInsertOptional = replica
      .readAvailableOptionalFields(item.address)
      .some((entry) => entry.field === fieldId);
    if (!canInsertOptional) {
      return <Text tone="subtle">{"—"}</Text>;
    }
    return (
      <Button
        disabled={closing}
        onClick={() => void replica.execute(insertOptionalField, item.address, fieldId)}
        size="sm"
        variant="ghost"
      >
        <Icon glyph={Plus} size="xs" />
        {t("view.tableAddField")}
      </Button>
    );
  }

  const values = replica.readOutline(tupleRow.node).rows;
  const primaryValue = values[0];

  const pickOption = (optionId: NodeId) => {
    let slotNode: NodeAddress | undefined;
    if (primaryValue !== undefined && plainText(primaryValue.name).trim() === "" && !primaryValue.hasChildren) {
      slotNode = primaryValue.node;
    } else {
      for (const existing of values) {
        replica.execute(deleteOccurrence, existing);
      }
      const afterDelete = replica.readOutline(tupleRow.node).rows[0];
      slotNode =
        afterDelete !== undefined && plainText(afterDelete.name).trim() === ""
          ? afterDelete.node
          : replica.execute(create, tupleRow.node);
    }
    if (slotNode !== undefined) {
      replica.execute(enterReference, { parent: tupleRow.node, node: slotNode }, optionId, "pick");
    }
  };

  return (
    <Flex align="center" gap="1">
      <Box flexGrow="1" minWidth="0">
        {primaryValue !== undefined ? (
          <LineEditor
            act={(action) => {
              if (action === "undo") {
                replica.undo();
              } else if (action === "redo") {
                replica.redo();
              }
            }}
            edit={(delta) => replica.execute(editLineText, primaryValue, delta)}
            focus={undefined}
            placeholder={t("outline.emptyHint")}
            runs={primaryValue.name}
            writable={!closing && primaryValue.canEditName}
          />
        ) : (
          <Button
            disabled={closing}
            onClick={() => void replica.execute(create, tupleRow.node)}
            size="sm"
            variant="ghost"
          >
            <Icon glyph={Plus} size="xs" />
            {t("view.tableAddField")}
          </Button>
        )}
      </Box>
      {fieldOptions.length > 0 && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <IconButton aria-label={t("view.tablePickOption")} disabled={closing} size="sm" variant="ghost">
              <Icon glyph={ChevronDown} size="xs" />
            </IconButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end">
            {fieldOptions.map((option) => (
              <DropdownMenu.Item
                key={addressKey(option.node)}
                onSelect={() => {
                  if (!isProjected(option.node)) {
                    pickOption(option.node);
                  }
                }}
              >
                {plainText(option.name).trim() || t("nav.untitled")}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      )}
    </Flex>
  );
}
