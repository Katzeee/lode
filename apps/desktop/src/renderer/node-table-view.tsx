// Purpose: Renders the registered "table" NodeView whose rows reuse OutlineRow (with selection and Command Registry menus) and field cells delegate to <NodeView>.

import { memo, useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import {
  addressKey,
  addTag,
  create,
  isProjected,
  sameAddress,
  setViewColumns,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Flex, Icon, Outline, Table, Text } from "@cairn/ui";
import { Hash } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { BlankColumnHeaderEditor, TableAddColumnHead, TableFieldCell } from "./node-table-cell.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, sortDirectionFor, toggleViewSort, viewAccountFor } from "./node-view-helpers.ts";
import type { NodeViewProps } from "./node-view-registry.tsx";
import type { ActionContext } from "./outline-actions.ts";
import { OutlineRow, type RowInteractionHandlers } from "./outline-row.tsx";
import type { OutlineSelection } from "./outline-selection.ts";
import { useOutlineTree } from "./use-outline-tree.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { pathKeyOf, plainText, type NodePath, type TreeRow } from "./workspace-helpers.ts";

type RowCellTuple = Readonly<{
  fieldId: NodeId;
  address: NodeAddress | undefined;
  definition: NodeAddress | undefined;
}>;

function sameRowCellTuples(a: readonly RowCellTuple[], b: readonly RowCellTuple[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (entry, i) =>
        entry.fieldId === b[i]!.fieldId &&
        (entry.address === undefined || b[i]!.address === undefined
          ? entry.address === b[i]!.address
          : sameAddress(entry.address, b[i]!.address)) &&
        (entry.definition === undefined || b[i]!.definition === undefined
          ? entry.definition === b[i]!.definition
          : sameAddress(entry.definition, b[i]!.definition)),
    )
  );
}

type NodeTableRowProps = Readonly<{
  replica: Workspace;
  row: TreeRow;
  columns: readonly NodeId[];
  closing: boolean;
  selection: OutlineSelection;
  actionContextRef: RefObject<ActionContext>;
  interactions: RowInteractionHandlers;
  renderPlaceholder: (parent: NodeAddress, parentPath: NodePath, label?: string) => ReactNode;
  onRowFocus: (row: TreeRow) => void;
}>;

const NodeTableRow = memo(function NodeTableRowImpl({
  replica,
  row,
  columns,
  closing,
  selection,
  actionContextRef,
  interactions,
  renderPlaceholder,
  onRowFocus,
}: NodeTableRowProps) {
  const columnsKey = columns.join(",");
  const rowNodeKey = addressKey(row.line.node);
  const cells = useWorkspaceRead(
    replica,
    (): readonly RowCellTuple[] => {
      if (columns.length === 0) {
        return [];
      }
      const tuplesByField = new Map<NodeId, Readonly<{ address: NodeAddress; definition: NodeAddress }>>();
      for (const child of replica.readChildStructure(row.line.node)) {
        if (
          child.isTuple &&
          child.definition !== undefined &&
          !isProjected(child.definition) &&
          !tuplesByField.has(child.definition)
        ) {
          tuplesByField.set(child.definition, { address: child.node, definition: child.definition });
        }
      }
      return columns.map((fieldId) => {
        const tuple = tuplesByField.get(fieldId);
        return { fieldId, address: tuple?.address, definition: tuple?.definition };
      });
    },
    [rowNodeKey, columnsKey],
    sameRowCellTuples,
  );
  return (
    <Table.Row interactive onFocusCapture={() => onRowFocus(row)}>
      <Table.Cell minWidth="lg">
        <Outline.Root busy={closing} inset="inline">
          <OutlineRow
            actionContextRef={actionContextRef}
            inTable
            interactions={interactions}
            renderPlaceholder={renderPlaceholder}
            row={row}
            selection={selection}
          />
        </Outline.Root>
      </Table.Cell>
      {cells.map((cell) => (
        <Table.Cell key={cell.fieldId} minWidth="sm">
          <TableFieldCell
            fieldId={cell.fieldId}
            itemAddress={row.line.node}
            rowPath={row.path}
            tupleAddress={cell.address}
            tupleDefinition={cell.definition}
          />
        </Table.Cell>
      ))}
      <Table.Cell />
    </Table.Row>
  );
});

export function NodeTableView({
  node,
  nodePath,
  title,
  viewItems: providedViewItems,
  createRowSignal = 0,
}: NodeViewProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { replica, closing } = pane;
  const nodeKey = addressKey(node);
  const { viewAccount, viewItems, columnHeaders, queryTag, queryTagName, resolvedTitle } =
    useWorkspaceRead(replica, () => {
      const account = viewAccountFor(replica);
      const items = providedViewItems ?? replica.readViewItems(node, account);
      const cols = items.view.config.columns ?? [];
      const tag = items.primarySupertag;
      return {
        viewAccount: account,
        viewItems: items,
        columnHeaders: cols.map((fieldId) => ({ fieldId, header: replica.readNodeHeader(fieldId) })),
        queryTag: tag,
        queryTagName:
          tag === undefined ? undefined : plainText(replica.readNodeHeader(tag).name).trim() || t("nav.untitled"),
        resolvedTitle: title ?? (plainText(replica.readNodeHeader(node).name).trim() || t("nav.untitled")),
      };
    }, [nodeKey, providedViewItems, title, t]);
  const { view } = viewItems;
  const rawColumns = view.config.columns ?? [];
  const columnsKey = rawColumns.join(",");
  const columns = useMemo(() => rawColumns, [columnsKey]);
  const columnSet = useMemo(() => new Set(columns), [columns]);
  const canAddRow = viewItems.isSearch !== true || queryTag !== undefined;
  const resolveCandidateFields = () => collectCandidateFields(replica, node, viewItems, queryTag);

  const tree = useOutlineTree({
    root: node,
    rootPath: nodePath,
    viewItems,
    defaultCollapseTopLevel: true,
    excludeFieldDefinitions: columnSet,
    createDraftNode:
      queryTag === undefined
        ? undefined
        : () => {
            const created = replica.execute(create, replica.system.home);
            if (created !== undefined) {
              replica.execute(addTag, [created], queryTag);
            }
            return created;
          },
  });

  const parentPathKey = pathKeyOf(nodePath);
  const activateDraftRef = useRef(pane.activateDraft);
  activateDraftRef.current = pane.activateDraft;

  useEffect(() => {
    if (createRowSignal > 0 && canAddRow) {
      activateDraftRef.current(parentPathKey);
    }
  }, [createRowSignal, canAddRow, parentPathKey]);

  const toggleColumn = (fieldId: NodeId, checked: boolean) => {
    const next = checked
      ? columnSet.has(fieldId)
        ? columns
        : [...columns, fieldId]
      : columns.filter((col) => col !== fieldId);
    replica.execute(setViewColumns, node, next, viewAccount);
  };

  const totalColumns = columns.length + 2;

  return (
    <div onMouseDown={tree.onRootMouseDown} ref={tree.rootRef}>
      <Table.Root cellAlign="top" label={t("view.tableLabel", resolvedTitle)} size="sm" stickyHeader variant="plain">
        <Table.Header>
          <Table.Row>
            <Table.Head
              minWidth="lg"
              onSort={() => toggleViewSort(replica, node, { type: "name" }, view.config.sort)}
              sort={sortDirectionFor(view.config.sort, { type: "name" })}
            >
              {queryTagName !== undefined ? (
                <Flex align="center" gap="1">
                  <Icon glyph={Hash} size="xs" />
                  {queryTagName}
                </Flex>
              ) : (
                t("view.tableNameColumn")
              )}
            </Table.Head>
            {columnHeaders.map(({ fieldId, header: fieldHeader }) => {
              const fieldName = plainText(fieldHeader.name).trim();
              const sortField = { type: "field", field: fieldId } as const;
              return (
                <Table.Head
                  key={fieldId}
                  minWidth="sm"
                  onSort={
                    fieldName === "" ? undefined : () => toggleViewSort(replica, node, sortField, view.config.sort)
                  }
                  sort={fieldName === "" ? undefined : sortDirectionFor(view.config.sort, sortField)}
                >
                  {fieldName === "" ? (
                    <BlankColumnHeaderEditor
                      fieldId={fieldId}
                      replica={replica}
                      runs={fieldHeader.name}
                      writable={!closing && fieldHeader.canEditName}
                    />
                  ) : (
                    fieldName
                  )}
                </Table.Head>
              );
            })}
            <TableAddColumnHead
              candidateFields={resolveCandidateFields}
              closing={closing}
              columnSet={columnSet}
              onToggleColumn={toggleColumn}
              replica={replica}
            />
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {tree.roots.length === 0 && !canAddRow ? (
            <Table.Row>
              <Table.Cell colSpan={totalColumns}>
                <Text size="label" tone="muted">
                  {t("view.tableEmpty")}
                </Text>
              </Table.Cell>
            </Table.Row>
          ) : (
            tree.roots.map((row) => (
              <NodeTableRow
                actionContextRef={tree.actionContextRef}
                closing={closing}
                columns={columns}
                interactions={tree.rowInteractions}
                key={row.pathKey}
                onRowFocus={tree.onRowFocus}
                renderPlaceholder={tree.renderPlaceholder}
                replica={replica}
                row={row}
                selection={tree.selection}
              />
            ))
          )}
          {canAddRow && (
            <Table.Row>
              <Table.Cell colSpan={totalColumns}>
                <Outline.Root busy={closing} inset="inline">
                  {tree.renderPlaceholder(node, nodePath, t("view.tableAddRow"))}
                </Outline.Root>
              </Table.Cell>
            </Table.Row>
          )}
        </Table.Body>
      </Table.Root>
    </div>
  );
}
