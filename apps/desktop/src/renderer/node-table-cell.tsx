// Purpose: Renders node-centric table field cells (reusing EmbeddedOutline/OutlineRow for values) and the table's add-column header control.

import {
  addressKey,
  create,
  deleteOccurrence,
  enterReference,
  insertOptionalField,
  isProjected,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Box, Button, DropdownMenu, Flex, Icon, IconButton, Outline, Table, Text } from "@cairn/ui";
import { ChevronDown, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { EmbeddedOutline } from "./embedded-outline.tsx";
import type { PinFor } from "./node-menu.tsx";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type TableFieldCellProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  itemAddress: NodeAddress;
  fieldId: NodeId;
  ancestorPath: ReadonlySet<string>;
  closing: boolean;
  pinFor: PinFor;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
}>;

export function TableFieldCell({
  sessions,
  replica,
  itemAddress,
  fieldId,
  ancestorPath,
  closing,
  pinFor,
  onOpenNode,
  onZoomOut,
}: TableFieldCellProps) {
  const { t } = useI18n();
  const rows = replica.readOutline(itemAddress).rows;
  const tupleRow = rows.find(
    (row) => row.kind === "tuple" && row.definition !== undefined && sameAddress(row.definition, fieldId),
  );
  const fieldOptions = replica
    .readOutline(fieldId)
    .rows.filter((row) => row.kind !== "tuple" && !isProjected(row.node));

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

  if (values.length === 0) {
    return (
      <Outline.Root inset="inline">
        <Outline.Placeholder
          disabled={closing}
          label={t("view.tableAddField")}
          onActivate={() => void replica.execute(create, tupleRow.node)}
        />
      </Outline.Root>
    );
  }

  const cellAncestorPath = new Set(ancestorPath);
  cellAncestorPath.add(addressKey(itemAddress));
  cellAncestorPath.add(addressKey(tupleRow.node));

  return (
    <Flex align="start" gap="1">
      <Box flexGrow="1" minWidth="0">
        <EmbeddedOutline
          ancestorPath={cellAncestorPath}
          closing={closing}
          defaultCollapseTopLevel
          inset="inline"
          onOpenNode={onOpenNode}
          onZoomOut={onZoomOut}
          pinFor={pinFor}
          replica={replica}
          root={tupleRow.node}
          sessions={sessions}
          showPlaceholder={false}
        />
      </Box>
      {fieldOptions.length > 0 && (
        <Table.RowActions>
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
        </Table.RowActions>
      )}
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
