// Purpose: Renders memoized, dependency-tracked table field cells via FieldValueControl and FieldValidationBadge, plus column header controls.

import { memo, useState } from "react";
import {
  addressKey,
  editText,
  insertOptionalField,
  sameAddress,
  type NodeAddress,
  type NodeId,
  type OutlineNameRun,
  type Workspace,
} from "@lode/core";
import { Box, Button, DropdownMenu, Flex, Icon, Outline, Table, Text } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { PageHeaderTarget } from "./commands/types.ts";
import { FieldValidationBadge } from "./field-validation-badge.tsx";
import { FieldValueControl } from "./field-value-control.tsx";
import { LineEditor } from "./line-editor.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { useHeaderCommandSurface } from "./use-page-command-context.ts";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { extendPath, pathKeyOf, plainText, stableAddressKey, type NodePath } from "./workspace-helpers.ts";

type BlankColumnHeaderEditorProps = Readonly<{
  replica: Workspace;
  fieldId: NodeId;
  runs: readonly OutlineNameRun[];
  writable: boolean;
}>;

export function BlankColumnHeaderEditor({ replica, fieldId, runs, writable }: BlankColumnHeaderEditorProps) {
  const { t } = useI18n();
  const fieldTarget: PageHeaderTarget = {
    kind: "page-header",
    node: fieldId,
    title: plainText(runs).trim() || t("nav.untitled"),
    offersChildInput: false,
    isSchemaRoot: false,
  };
  const activateFieldSurface = useHeaderCommandSurface(fieldTarget);

  return (
    <LineEditor
      act={(action) => {
        if (action === "outline.undo") {
          replica.undo();
          return true;
        }
        if (action === "outline.redo") {
          replica.redo();
          return true;
        }
        return false;
      }}
      edit={(delta) => replica.execute(editText, fieldId, delta)}
      focus={undefined}
      immediatePlaceholder
      onFocus={activateFieldSurface}
      placeholder={t("outline.emptyHint")}
      runs={runs}
      writable={writable}
    />
  );
}

type TableFieldCellProps = Readonly<{
  itemAddress: NodeAddress;
  rowPath: NodePath;
  fieldId: NodeId;
  tupleAddress: NodeAddress | undefined;
  tupleDefinition: NodeAddress | undefined;
}>;

function sameOptionalAddress(a: NodeAddress | undefined, b: NodeAddress | undefined): boolean {
  return a === undefined || b === undefined ? a === b : sameAddress(a, b);
}

function areCellPropsEqual(prev: TableFieldCellProps, next: TableFieldCellProps): boolean {
  return (
    prev.fieldId === next.fieldId &&
    sameAddress(prev.itemAddress, next.itemAddress) &&
    sameOptionalAddress(prev.tupleAddress, next.tupleAddress) &&
    sameOptionalAddress(prev.tupleDefinition, next.tupleDefinition) &&
    pathKeyOf(prev.rowPath) === pathKeyOf(next.rowPath)
  );
}

export const TableFieldCell = memo(function TableFieldCellImpl({
  itemAddress,
  rowPath,
  fieldId,
  tupleAddress,
  tupleDefinition,
}: TableFieldCellProps) {
  const { t } = useI18n();
  const { replica, closing } = useNodeTreePane();
  const canInsertOptional = useWorkspaceRead(
    replica,
    () =>
      tupleAddress === undefined &&
      replica.readAvailableOptionalFields(itemAddress).some((entry) => entry.field === fieldId),
    [tupleAddress === undefined, addressKey(itemAddress), fieldId],
  );

  if (tupleAddress === undefined) {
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

  const tuplePath = extendPath(extendPath(rowPath, `cell:${fieldId}`), stableAddressKey(replica, tupleAddress));

  return (
    <Flex align="start" gap="1">
      <Box flexGrow="1" minWidth="0">
        <FieldValueControl
          closing={closing}
          context="table"
          fieldDefinition={tupleDefinition ?? fieldId}
          tupleAddress={tupleAddress}
          tuplePath={tuplePath}
        />
      </Box>
      <FieldValidationBadge replica={replica} tupleAddress={tupleAddress} />
    </Flex>
  );
}, areCellPropsEqual);

type TableAddColumnHeadProps = Readonly<{
  replica: Workspace;
  candidateFields: readonly NodeId[] | (() => readonly NodeId[]);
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
  const [open, setOpen] = useState(false);
  const resolvedCandidates = open ? (typeof candidateFields === "function" ? candidateFields() : candidateFields) : [];
  return (
    <Table.Head align="end">
      <DropdownMenu.Root onOpenChange={setOpen} open={open}>
        <DropdownMenu.Trigger>
          <Button disabled={closing} size="sm" variant="ghost">
            <Icon glyph={Plus} size="xs" />
            {t("view.tableAddColumn")}
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          {resolvedCandidates.length === 0 ? (
            <DropdownMenu.Item disabled>
              <Text size="label" tone="muted">
                {t("view.columnsEmpty")}
              </Text>
            </DropdownMenu.Item>
          ) : (
            resolvedCandidates.map((fieldId) => (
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
