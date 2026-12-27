// Purpose: Renders memoized table field cells via FieldValueControl and FieldValidationBadge, plus editable column headers and add-column controls.

import { memo, useEffect, useState } from "react";
import { sameAddress, type NodeAddress, type NodeHeader, type NodeId, type OutlineNameRun } from "@lode/core/client";
import { Box, Button, DropdownMenu, Flex, Icon, Outline, Table } from "@cairn/ui";
import { Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { buildPageHeaderTarget } from "./commands/targets.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { FieldValidationBadge } from "./field-validation-badge.tsx";
import { FieldValueControl } from "./field-value-control.tsx";
import { LineEditor, type Focus } from "./line-editor.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { useWorkspaceRevision } from "./use-editor-query.ts";
import { useHeaderCommandSurface } from "./use-page-command-context.ts";
import { extendPath, pathKeyOf, plainText, runsTextLength, type NodePath } from "./workspace-helpers.ts";

type ColumnHeaderEditorProps = Readonly<{
  replica: EditorWorkspace;
  fieldId: NodeId;
  runs: readonly OutlineNameRun[];
  writable: boolean;
  autoFocus?: boolean;
  onAutoFocused?: () => void;
}>;

export function ColumnHeaderEditor({
  replica,
  fieldId,
  runs,
  writable,
  autoFocus = false,
  onAutoFocused,
}: ColumnHeaderEditorProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const syncTick = useWorkspaceRevision(replica);
  const [focus, setFocus] = useState<Focus>();
  const fieldTarget = buildPageHeaderTarget({
    node: fieldId,
    title: plainText(runs).trim() || t("nav.untitled"),
  });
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
        if (action === "outline.undo" || action === "outline.redo") {
          pane.history(action === "outline.undo" ? "undo" : "redo");
          return true;
        }
        return false;
      }}
      edit={(delta) => void replica.dispatch({ kind: "editText", address: fieldId, delta })}
      focus={focus}
      hasPendingEdit={() => replica.hasPendingEditForNode(fieldId)}
      immediatePlaceholder
      onFocus={activateFieldSurface}
      placeholder={t("outline.emptyHint")}
      runs={runs}
      syncTick={syncTick}
      writable={writable}
    />
  );
}

type TableFieldCellProps = Readonly<{
  rowPath: NodePath;
  fieldId: NodeId;
  tupleAddress: NodeAddress | undefined;
  tupleDefinition: NodeAddress | undefined;
  tupleKey: string | undefined;
}>;

function sameOptionalAddress(a: NodeAddress | undefined, b: NodeAddress | undefined): boolean {
  return a === undefined || b === undefined ? a === b : sameAddress(a, b);
}

function areCellPropsEqual(prev: TableFieldCellProps, next: TableFieldCellProps): boolean {
  return (
    prev.fieldId === next.fieldId &&
    prev.tupleKey === next.tupleKey &&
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
  tupleKey,
}: TableFieldCellProps) {
  const { replica, closing } = useNodeTreePane();

  if (tupleAddress === undefined || tupleKey === undefined) {
    return (
      <Outline.Root inset="inline">
        <Outline.Placeholder disabled />
      </Outline.Root>
    );
  }

  const tuplePath = extendPath(extendPath(rowPath, `cell:${fieldId}`), tupleKey);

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
  candidateFields: readonly Readonly<{ id: NodeId; header: NodeHeader }>[];
  columnSet: ReadonlySet<NodeId>;
  isSupertagTable: boolean;
  closing: boolean;
  onAddBlankColumn: () => void;
  onToggleColumn: (fieldId: NodeId, checked: boolean) => void;
}>;

export function TableAddColumnHead({
  candidateFields,
  columnSet,
  isSupertagTable,
  closing,
  onAddBlankColumn,
  onToggleColumn,
}: TableAddColumnHeadProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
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
          {candidateFields.length > 0 && <DropdownMenu.Separator />}
          {candidateFields.map(({ id: fieldId, header }) => (
            <DropdownMenu.CheckboxItem
              checked={columnSet.has(fieldId)}
              key={fieldId}
              onCheckedChange={(checked) => onToggleColumn(fieldId, checked)}
            >
              {plainText(header.name).trim() || t("nav.untitled")}
            </DropdownMenu.CheckboxItem>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </Table.Head>
  );
}
