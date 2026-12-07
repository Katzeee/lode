// Purpose: Renders table row context menus and node-centric field cells inside NodeTableView.

import {
  addressKey,
  create,
  deleteOccurrence,
  editLineText,
  enterReference,
  insertOptionalField,
  isProjected,
  sameAddress,
  setShowCheckbox,
  toggleDone,
  type NodeAddress,
  type NodeId,
  type ViewItem,
  type Workspace,
} from "@lode/core";
import { Box, Button, ContextMenu, DropdownMenu, Flex, Icon, IconButton, Outline, Table, Text } from "@cairn/ui";
import { ArrowUpRight, CheckSquare, ChevronDown, Plus, Square, Trash2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { LineEditor } from "./line-editor.tsx";
import { resolveRowBulletHue } from "./supertag-hue.ts";
import { TagChips } from "./tag-chips.tsx";
import { plainText } from "./workspace-helpers.ts";

type TableFieldCellProps = Readonly<{
  replica: Workspace;
  item: ViewItem;
  fieldId: NodeId;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function TableFieldCell({ replica, item, fieldId, closing, onOpenNode }: TableFieldCellProps) {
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
      return <Outline.Bullet placeholder />;
    }
    return (
      <Outline.Bullet
        label={t("view.tableAddField")}
        onClick={closing ? undefined : () => void replica.execute(insertOptionalField, item.address, fieldId)}
        placeholder
      />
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

  if (primaryValue === undefined) {
    return (
      <Outline.Bullet
        label={t("view.tableAddField")}
        onClick={closing ? undefined : () => void replica.execute(create, tupleRow.node)}
        placeholder
      />
    );
  }

  const isEmptyValue = plainText(primaryValue.name).trim() === "" && primaryValue.tags.length === 0;
  const valueHue = resolveRowBulletHue(primaryValue.node, primaryValue);

  return (
    <Flex align="center" gap="1">
      {isEmptyValue ? (
        <Outline.Bullet placeholder />
      ) : (
        <Outline.Bullet
          hue={valueHue}
          label={primaryValue.link === "reference" ? t("outline.openReference") : t("outline.openNode")}
          marker={primaryValue.isSupertag ? "tag" : primaryValue.kind === "search" ? "search" : "dot"}
          onClick={() => onOpenNode(primaryValue.node)}
          reference={primaryValue.link === "reference"}
        />
      )}
      <Box flexGrow="1" minWidth="0">
        <Flex align="center" gap="1" wrap="wrap">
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
            inline={primaryValue.tags.length > 0}
            placeholder={t("outline.emptyHint")}
            runs={primaryValue.name}
            writable={!closing && primaryValue.canEditName}
          />
          {primaryValue.tags.length > 0 && (
            <TagChips
              canRemove={primaryValue.canRemoveTags}
              closing={closing}
              host={primaryValue.node}
              onOpenNode={onOpenNode}
              replica={replica}
              tags={primaryValue.tags}
            />
          )}
        </Flex>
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

type TableRowMenuProps = Readonly<{
  replica: Workspace;
  address: NodeAddress;
  item: ViewItem;
  closing: boolean;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function TableRowMenu({ replica, address, item, closing, onOpenNode }: TableRowMenuProps) {
  const { t } = useI18n();
  const doneState = replica.readDoneState(item.address);

  return (
    <>
      <ContextMenu.Item onSelect={() => onOpenNode(item.address)}>
        <Icon glyph={ArrowUpRight} size="sm" />
        {item.link === "reference" ? t("outline.openReference") : t("outline.openNode")}
      </ContextMenu.Item>
      <ContextMenu.Separator />
      <ContextMenu.Item
        disabled={closing}
        onSelect={() => {
          const nextShow = doneState.showCheckbox ? (doneState.inheritedShowCheckbox ? false : null) : true;
          replica.execute(setShowCheckbox, item.address, nextShow);
        }}
      >
        <Icon glyph={doneState.showCheckbox ? Square : CheckSquare} size="sm" />
        {doneState.showCheckbox ? t("done.hideCheckbox") : t("done.showCheckbox")}
      </ContextMenu.Item>
      {doneState.showCheckbox && (
        <ContextMenu.Item disabled={closing} onSelect={() => void replica.execute(toggleDone, item.address)}>
          <Icon glyph={doneState.isDone ? Square : CheckSquare} size="sm" />
          {doneState.isDone ? t("done.markNotDone") : t("done.markDone")}
        </ContextMenu.Item>
      )}
      {item.source === "child" && (
        <>
          <ContextMenu.Separator />
          <ContextMenu.Item
            disabled={closing}
            onSelect={() => void replica.execute(deleteOccurrence, { parent: address, node: item.address })}
            variant="destructive"
          >
            <Icon glyph={Trash2} size="sm" />
            {item.link === "reference" ? t("outline.removeReference") : t("outline.deleteNode")}
          </ContextMenu.Item>
        </>
      )}
    </>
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
