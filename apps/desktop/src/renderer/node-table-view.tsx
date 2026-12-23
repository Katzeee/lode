// Purpose: Renders the registered "table" NodeView whose rows reuse OutlineRow, headers delegate to TableTitleHead/TableFieldColumnHead, and cells delegate to TableFieldCell.

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  addBlankTableColumn,
  addressKey,
  addTag,
  create,
  sameAddress,
  setViewColumns,
  type NodeAddress,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { Outline, Table, Text } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { PaneViewParentProvider } from "./focus-scope.tsx";
import { TableAddColumnHead, TableFieldCell } from "./node-table-cell.tsx";
import { TableFieldColumnHead, TableTitleHead } from "./node-table-header.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, viewAccountFor } from "./node-view-helpers.ts";
import type { NodeViewProps } from "./node-view-registry.tsx";
import type { ActionContext } from "./outline-actions.ts";
import { OutlineRow, type RowInteractionHandlers } from "./outline-row.tsx";
import { isRowEffectivelySelected, type OutlineSelection } from "./outline-selection.ts";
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
      return columns.map((fieldId) => {
        const resolved = replica.readTableCellTuple(row.line.node, fieldId);
        return { fieldId, address: resolved?.tuple, definition: resolved?.definition };
      });
    },
    [rowNodeKey, columnsKey],
    sameRowCellTuples,
  );
  const rowSelected = isRowEffectivelySelected(selection, row.pathKey);
  const rowContextAnchored = selection.contextAnchor === row.pathKey;
  return (
    <Table.Row
      contextAnchored={rowContextAnchored}
      interactive
      onFocusCapture={(event) => {
        if (event.target instanceof Element && event.target.closest("[data-pane-site]") !== null) {
          return;
        }
        const innerRow =
          event.target instanceof Element ? event.target.closest<HTMLElement>("[data-outline-row]") : null;
        if (innerRow === null || innerRow.dataset.outlineRow === row.pathKey) {
          onRowFocus(row);
        }
      }}
      selected={rowSelected}
    >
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
          <PaneViewParentProvider value={{ hostRowPathKey: row.pathKey, slot: `cell:${cell.fieldId}` }}>
            <TableFieldCell
              fieldId={cell.fieldId}
              rowPath={row.path}
              tupleAddress={cell.address}
              tupleDefinition={cell.definition}
            />
          </PaneViewParentProvider>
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
  homepageSupertag,
  excludeOwnFields = false,
  createRowSignal = 0,
}: NodeViewProps) {
  const { t } = useI18n();
  const commandHost = useCommandHost();
  const pane = useNodeTreePane();
  const { replica, closing } = pane;
  const [focusColumnId, setFocusColumnId] = useState<NodeId>();
  const clearFocusColumn = useCallback(() => setFocusColumnId(undefined), []);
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
        columnHeaders: cols.map((fieldId) => ({
          fieldId,
          header: replica.readNodeHeader(fieldId),
          canEditName: replica.canEditTableColumnName(node, fieldId, homepageSupertag),
        })),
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
    inTable: true,
    tableColumns: columns,
    rootTupleMode: excludeOwnFields ? "exclude" : "all",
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
      if (commandHost.vimHost.enabled) {
        commandHost.vimHost.controller.forceMode("insert");
      }
    }
  }, [createRowSignal, canAddRow, commandHost.vimHost, parentPathKey]);

  const toggleColumn = (fieldId: NodeId, checked: boolean) => {
    const next = checked
      ? columnSet.has(fieldId)
        ? columns
        : [...columns, fieldId]
      : columns.filter((col) => col !== fieldId);
    replica.execute(setViewColumns, node, next, viewAccount);
  };

  const addBlankColumn = () => {
    const created = replica.execute(addBlankTableColumn, node, viewAccount, homepageSupertag);
    if (created !== undefined) {
      setFocusColumnId(created);
    }
  };

  const totalColumns = columns.length + 2;

  return (
    <div onMouseDown={tree.onRootMouseDown} ref={tree.rootRef}>
      <Table.Root cellAlign="top" label={t("view.tableLabel", resolvedTitle)} size="sm" stickyHeader variant="plain">
        <Table.Header>
          <Table.Row>
            <TableTitleHead
              closing={closing}
              queryTagName={queryTagName}
              replica={replica}
              sort={view.config.sort}
              tableNode={node}
            />
            {columnHeaders.map(({ fieldId, header: fieldHeader, canEditName: canEditColumnName }) => (
              <TableFieldColumnHead
                autoFocus={focusColumnId === fieldId}
                canEditName={canEditColumnName}
                closing={closing}
                fieldHeader={fieldHeader}
                fieldId={fieldId}
                key={fieldId}
                onAutoFocused={clearFocusColumn}
                onConfigureField={(id) => pane.onOpenConfigure(id)}
                onHideColumn={(id) => toggleColumn(id, false)}
                replica={replica}
                sort={view.config.sort}
                tableNode={node}
              />
            ))}
            <TableAddColumnHead
              candidateFields={resolveCandidateFields}
              closing={closing}
              columnSet={columnSet}
              isSupertagTable={homepageSupertag !== undefined}
              onAddBlankColumn={addBlankColumn}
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
