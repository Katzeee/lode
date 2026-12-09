// Purpose: Renders node-centric table field cells via the unified FieldValueControl and FieldValidationBadge, plus the add-column header control.

import { insertOptionalField, sameAddress, type NodeAddress, type NodeId, type Workspace } from "@lode/core";
import { Box, Button, DropdownMenu, Flex, Icon, Outline, Table, Text } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { FieldValidationBadge } from "./field-validation-badge.tsx";
import { FieldValueControl } from "./field-value-control.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { extendPath, plainText, stableAddressKey, type NodePath } from "./workspace-helpers.ts";

type TableFieldCellProps = Readonly<{
  itemAddress: NodeAddress;
  rowPath: NodePath;
  fieldId: NodeId;
}>;

export function TableFieldCell({ itemAddress, rowPath, fieldId }: TableFieldCellProps) {
  const { t } = useI18n();
  const { replica, closing } = useNodeTreePane();
  const rows = replica.readOutline(itemAddress).rows;
  const tupleRow = rows.find(
    (row) => row.kind === "tuple" && row.definition !== undefined && sameAddress(row.definition, fieldId),
  );

  if (tupleRow === undefined) {
    const canInsertOptional = replica.readAvailableOptionalFields(itemAddress).some((entry) => entry.field === fieldId);
    if (!canInsertOptional) {
      return (
        <Outline.Root inset="inline">
          <Outline.Placeholder disabled />
        </Outline.Root>
      );
    }
    return (
      <Outline.Root inset="inline">
        <Outline.Placeholder
          disabled={closing}
          label={t("view.tableAddField")}
          onActivate={() => void replica.execute(insertOptionalField, itemAddress, fieldId)}
        />
      </Outline.Root>
    );
  }

  const tuplePath = extendPath(extendPath(rowPath, `cell:${fieldId}`), stableAddressKey(replica, tupleRow.node));

  return (
    <Flex align="start" gap="1">
      <Box flexGrow="1" minWidth="0">
        <FieldValueControl
          closing={closing}
          context="table"
          fieldDefinition={tupleRow.definition ?? fieldId}
          tupleAddress={tupleRow.node}
          tuplePath={tuplePath}
        />
      </Box>
      <FieldValidationBadge replica={replica} tupleAddress={tupleRow.node} />
    </Flex>
  );
}

type TableAddColumnHeadProps = Readonly<{
  replica: Workspace;
  candidateFields: readonly NodeId[];
  columnSet: ReadonlySet<NodeId>;
  closing: boolean;
  onToggleColumn: (fieldId: NodeId, checked: boolean) => void;
}>;

export function TableAddColumnHead({
  replica,
  candidateFields,
  columnSet,
  closing,
  onToggleColumn,
}: TableAddColumnHeadProps) {
  const { t } = useI18n();
  return (
    <Table.Head align="end">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          <Button disabled={closing} size="sm" variant="ghost">
            <Icon glyph={Plus} size="xs" />
            {t("view.tableAddColumn")}
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          {candidateFields.length === 0 ? (
            <DropdownMenu.Item disabled>
              <Text size="label" tone="muted">
                {t("view.columnsEmpty")}
              </Text>
            </DropdownMenu.Item>
          ) : (
            candidateFields.map((fieldId) => (
              <DropdownMenu.CheckboxItem
                checked={columnSet.has(fieldId)}
                key={fieldId}
                onCheckedChange={(checked) => onToggleColumn(fieldId, checked)}
              >
                {plainText(replica.readNodeHeader(fieldId).name).trim() || t("nav.untitled")}
              </DropdownMenu.CheckboxItem>
            ))
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </Table.Head>
  );
}
