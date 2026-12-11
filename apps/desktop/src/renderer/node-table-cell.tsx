// Purpose: Renders memoized, dependency-tracked table field cells via FieldValueControl and FieldValidationBadge, plus editable column headers and add-column controls.

import { memo, useEffect, useState } from "react";
import { editText, sameAddress, type NodeAddress, type NodeId, type OutlineNameRun, type Workspace } from "@lode/core";
import { Box, Button, DropdownMenu, Flex, Icon, Outline, Table } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { PageHeaderTarget } from "./commands/types.ts";
import { FieldValidationBadge } from "./field-validation-badge.tsx";
import { FieldValueControl } from "./field-value-control.tsx";
import { LineEditor, type Focus } from "./line-editor.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { useHeaderCommandSurface } from "./use-page-command-context.ts";
import {
  extendPath,
  pathKeyOf,
  plainText,
  runsTextLength,
  stableAddressKey,
  type NodePath,
} from "./workspace-helpers.ts";

type ColumnHeaderEditorProps = Readonly<{
  replica: Workspace;
  fieldId: NodeId;
  runs: readonly OutlineNameRun[];
  closing?: boolean;
  writable: boolean;
  autoFocus?: boolean;
  onAutoFocused?: () => void;
}>;

export function ColumnHeaderEditor({
  replica,
  fieldId,
  runs,
  closing = false,
  writable,
  autoFocus = false,
  onAutoFocused,
}: ColumnHeaderEditorProps) {
  const { t } = useI18n();
  const [focus, setFocus] = useState<Focus>();
  const fieldTarget: PageHeaderTarget = {
    kind: "page-header",
    node: fieldId,
    title: plainText(runs).trim() || t("nav.untitled"),
    offersChildInput: false,
    isSchemaRoot: false,
  };
  const activateFieldSurface = useHeaderCommandSurface(fieldTarget);

  useEffect(() => {
    if (autoFocus && writable) {
      setFocus((prev) => ({
        key: fieldId,
        offset: runsTextLength(runs),
        sequence: (prev?.sequence ?? 0) + 1,
      }));
      onAutoFocused?.();
    }
  }, [autoFocus, fieldId, onAutoFocused, runs, writable]);

  return (
    <LineEditor
      act={(action) => {
        if (closing) {
          return false;
        }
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
      focus={focus}
      immediatePlaceholder
      onFocus={activateFieldSurface}
      placeholder={t("outline.emptyHint")}
      runs={runs}
      writable={writable}
    />
  );
}

type TableFieldCellProps = Readonly<{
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
    sameOptionalAddress(prev.tupleAddress, next.tupleAddress) &&
    sameOptionalAddress(prev.tupleDefinition, next.tupleDefinition) &&
    pathKeyOf(prev.rowPath) === pathKeyOf(next.rowPath)
  );
}

export const TableFieldCell = memo(function TableFieldCellImpl({
  rowPath,
  fieldId,
  tupleAddress,
  tupleDefinition,
}: TableFieldCellProps) {
  const { replica, closing } = useNodeTreePane();

  if (tupleAddress === undefined) {
    return (
      <Outline.Root inset="inline">
        <Outline.Placeholder disabled />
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
  isSupertagTable: boolean;
  closing: boolean;
  onAddBlankColumn: () => void;
  onToggleColumn: (fieldId: NodeId, checked: boolean) => void;
}>;

export function TableAddColumnHead({
  replica,
  candidateFields,
  columnSet,
  isSupertagTable,
  closing,
  onAddBlankColumn,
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
            {isSupertagTable ? t("view.tableAddField") : t("view.tableAddColumn")}
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          <DropdownMenu.Item disabled={closing} onSelect={onAddBlankColumn}>
            <Icon glyph={Plus} size="xs" />
            {isSupertagTable ? t("view.tableAddField") : t("view.tableNewColumn")}
          </DropdownMenu.Item>
          {resolvedCandidates.length > 0 && <DropdownMenu.Separator />}
          {resolvedCandidates.map((fieldId) => (
            <DropdownMenu.CheckboxItem
              checked={columnSet.has(fieldId)}
              key={fieldId}
              onCheckedChange={(checked) => onToggleColumn(fieldId, checked)}
            >
              {plainText(replica.readNodeHeader(fieldId).name).trim() || t("nav.untitled")}
            </DropdownMenu.CheckboxItem>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </Table.Head>
  );
}
