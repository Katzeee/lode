// Purpose: Renders the registered "table" NodeView whose rows reuse OutlineRow, headers delegate to TableTitleHead/TableFieldColumnHead, and cells delegate to TableFieldCell.

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { addressKey, type NodeAddress, type NodeId } from "@lode/core/client";
import type { EditorTableCellData } from "@lode/daemon/editor-contract";
import { Outline, Table, Text } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { useCommandHost } from "./command-host-context.tsx";
import { PaneViewParentProvider } from "./focus-scope.tsx";
import { TableAddColumnHead, TableFieldCell } from "./node-table-cell.tsx";
import { TableFieldColumnHead, TableTitleHead } from "./node-table-header.tsx";
import { draftFocusKey, useNodeTreePane } from "./node-tree-context.tsx";
import { LOCAL_VIEW_ACCOUNT, viewAccountFromFlag } from "./node-view-helpers.ts";
import type { NodeViewProps } from "./node-view-registry.tsx";
import type { ActionContext } from "./outline-actions.ts";
import { OutlineRow, type RowInteractionHandlers } from "./outline-row.tsx";
import { isRowEffectivelySelected, type OutlineSelection } from "./outline-selection.ts";
import { useEditorQuery } from "./use-editor-query.ts";
import { useOutlineTree } from "./use-outline-tree.tsx";
import { pathKeyOf, type NodePath, type TreeRow } from "./workspace-helpers.ts";

type NodeTableRowProps = Readonly<{
  row: TreeRow;
  columns: readonly NodeId[];
  cellsByKey: Readonly<Record<string, EditorTableCellData>>;
  closing: boolean;
  selection: OutlineSelection;
  actionContextRef: RefObject<ActionContext>;
  interactions: RowInteractionHandlers;
  renderPlaceholder: (parent: NodeAddress, parentPath: NodePath, label?: string) => ReactNode;
  onRowFocus: (row: TreeRow) => void;
}>;

const NodeTableRow = memo(function NodeTableRowImpl({
  row,
  columns,
  cellsByKey,
  closing,
  selection,
  actionContextRef,
  interactions,
  renderPlaceholder,
  onRowFocus,
}: NodeTableRowProps) {
  const rowNodeKey = addressKey(row.line.node);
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
      {columns.map((fieldId) => {
        const cell = cellsByKey[`${rowNodeKey}::${fieldId}`];
        return (
          <Table.Cell key={fieldId} minWidth="sm">
            <PaneViewParentProvider value={{ hostRowPathKey: row.pathKey, slot: `cell:${fieldId}` }}>
              <TableFieldCell
                fieldId={fieldId}
                rowPath={row.path}
                tupleAddress={cell?.tuple.tuple}
                tupleDefinition={cell?.tuple.definition}
                tupleKey={cell?.tupleKey}
              />
            </PaneViewParentProvider>
          </Table.Cell>
        );
      })}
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
  const homepageKey = homepageSupertag === undefined ? "" : addressKey(homepageSupertag);
  const tableQuery = useMemo(
    () =>
      ({
        kind: "tableView",
        node,
        accountId: LOCAL_VIEW_ACCOUNT,
        ...(homepageSupertag !== undefined ? { homepageSupertag } : {}),
      }) as const,
    [nodeKey, homepageKey],
  );
  const tableData = useEditorQuery(replica, tableQuery);
  const viewItems = providedViewItems ?? tableData?.viewItems;
  const viewAccount = viewAccountFromFlag(tableData?.usesPersonalViews);
  const rawColumns = viewItems?.view.config.columns ?? [];
  const columnsKey = rawColumns.join(",");
  const columns = useMemo(() => rawColumns, [columnsKey]);
  const columnSet = useMemo(() => new Set(columns), [columns]);
  const queryTag = viewItems?.primarySupertag;
  const queryTagName = queryTag === undefined ? undefined : tableData?.queryTagName || t("nav.untitled");
  const resolvedTitle = title ?? (tableData?.nodeName || t("nav.untitled"));
  const canAddRow = viewItems?.isSearch !== true || queryTag !== undefined;
  const columnHeaders = tableData?.columns ?? [];
  const candidateFields = tableData?.candidateFields ?? [];
  const cellsByKey = tableData?.cells ?? {};

  const tree = useOutlineTree({
    root: node,
    rootPath: nodePath,
    viewItems,
    defaultCollapseTopLevel: true,
    excludeFieldDefinitions: columnSet,
    inTable: true,
    tableColumns: columns,
    tableCells: tableData?.cells,
    rootTupleMode: excludeOwnFields ? "exclude" : "all",
  });

  const parentPathKey = pathKeyOf(nodePath);
  const activateDraftRef = useRef(pane.activateDraft);
  activateDraftRef.current = pane.activateDraft;

  useEffect(() => {
    if (createRowSignal > 0 && canAddRow) {
      activateDraftRef.current(parentPathKey);
      if (commandHost.vimHost.enabled) {
        const outerSurface = commandHost.scopeRegistry.findInActivePath((scope) => scope.data?.vimSurface);
        commandHost.vimHost.enterDraftInsert(draftFocusKey(parentPathKey), outerSurface);
      }
    }
  }, [createRowSignal, canAddRow, commandHost.scopeRegistry, commandHost.vimHost, parentPathKey]);

  const toggleColumn = (fieldId: NodeId, checked: boolean) => {
    const next = checked
      ? columnSet.has(fieldId)
        ? columns
        : [...columns, fieldId]
      : columns.filter((col) => col !== fieldId);
    void replica.dispatch({ kind: "setViewColumns", address: node, columns: next, accountId: viewAccount });
  };

  const addBlankColumn = () => {
    void replica
      .dispatch({
        kind: "addBlankTableColumn",
        tableNode: node,
        supertag: homepageSupertag,
        accountId: viewAccount,
      })
      .then((created) => {
        if (created !== undefined) {
          setFocusColumnId(created);
        }
      });
  };

  const sort = viewItems?.view.config.sort ?? [];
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
              sort={sort}
              tableNode={node}
              viewAccount={viewAccount}
            />
            {columnHeaders.map(({ id: fieldId, header: fieldHeader, canEditName: canEditColumnName }) => (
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
                sort={sort}
                tableNode={node}
                viewAccount={viewAccount}
              />
            ))}
            <TableAddColumnHead
              candidateFields={candidateFields}
              closing={closing}
              columnSet={columnSet}
              isSupertagTable={homepageSupertag !== undefined}
              onAddBlankColumn={addBlankColumn}
              onToggleColumn={toggleColumn}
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
                cellsByKey={cellsByKey}
                closing={closing}
                columns={columns}
                interactions={tree.rowInteractions}
                key={row.pathKey}
                onRowFocus={tree.onRowFocus}
                renderPlaceholder={tree.renderPlaceholder}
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
