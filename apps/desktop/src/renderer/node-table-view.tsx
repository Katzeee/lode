// Purpose: Renders any node or live search as a Table whose rows and cells reuse the same OutlineRow tree (expandable, recursively Table-able, and column-filtered).

import { useEffect, useRef } from "react";
import {
  addTag,
  addressKey,
  create,
  editText,
  setViewColumns,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type Workspace,
} from "@lode/core";
import { Flex, Icon, Outline, Table, Text } from "@cairn/ui";
import { Hash } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { LineEditor } from "./line-editor.tsx";
import type { PinFor } from "./node-menu.tsx";
import { TableAddColumnHead, TableFieldCell } from "./node-table-cell.tsx";
import {
  collectCandidateFields,
  LOCAL_VIEW_ACCOUNT,
  primarySupertagInQuery,
  sortDirectionFor,
  toggleViewSort,
} from "./node-view-helpers.ts";
import { OutlineOverlays } from "./outline-overlays.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { useOutlineTree } from "./use-outline-tree.tsx";
import { plainText } from "./workspace-helpers.ts";
import type { WorkspaceSessions } from "./workspace-sessions.ts";

type NodeTableViewProps = Readonly<{
  sessions: WorkspaceSessions;
  replica: Workspace;
  address: NodeAddress;
  title: string;
  viewItems: NodeViewItems;
  closing: boolean;
  pinFor: PinFor;
  ancestorPath?: ReadonlySet<string>;
  createRowSignal?: number;
  onOpenNode: (node: NodeAddress) => void;
  onZoomOut: () => void;
}>;

export function NodeTableView({
  sessions,
  replica,
  address,
  title,
  viewItems,
  closing,
  pinFor,
  ancestorPath,
  createRowSignal = 0,
  onOpenNode,
  onZoomOut,
}: NodeTableViewProps) {
  const { t } = useI18n();
  const { view } = viewItems;
  const columns = view.config.columns ?? [];
  const columnSet = new Set(columns);
  const liveSearch = replica.readLiveSearch(address);
  const queryTag = liveSearch === undefined ? undefined : primarySupertagInQuery(liveSearch.query);
  const queryTagName =
    queryTag === undefined ? undefined : plainText(replica.readNodeHeader(queryTag).name).trim() || t("nav.untitled");
  const canAddRow = liveSearch === undefined || queryTag !== undefined;
  const candidateFields = collectCandidateFields(replica, address, viewItems, queryTag);

  const tableAncestorPath = new Set(ancestorPath);
  tableAncestorPath.add(addressKey(address));

  // Matches the reference system's NodeAsTableRow: table rows use the exact same OutlineRow tree
  // (collapsed at depth 0 by default, filtering out tuple fields already shown as table columns).
  const tree = useOutlineTree({
    replica,
    root: address,
    closing,
    viewItems,
    defaultCollapseTopLevel: true,
    excludeFieldDefinitions: columnSet,
    ancestorPath: tableAncestorPath,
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
    onOpenNode,
    onZoomOut,
  });

  const activateDraftRef = useRef(tree.activateDraft);
  activateDraftRef.current = tree.activateDraft;

  useEffect(() => {
    if (createRowSignal > 0 && canAddRow) {
      activateDraftRef.current(address);
    }
  }, [createRowSignal, canAddRow, address]);

  const toggleColumn = (fieldId: NodeId, checked: boolean) => {
    const next = checked
      ? columnSet.has(fieldId)
        ? columns
        : [...columns, fieldId]
      : columns.filter((col) => col !== fieldId);
    replica.execute(setViewColumns, address, next, LOCAL_VIEW_ACCOUNT);
  };

  const totalColumns = columns.length + 2;

  return (
    <>
      <Table.Root label={t("view.tableLabel", title)} size="sm" stickyHeader variant="plain">
        <Table.Header>
          <Table.Row>
            <Table.Head
              onSort={() => toggleViewSort(replica, address, { type: "name" }, view.config.sort)}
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
            {columns.map((fieldId) => {
              const fieldHeader = replica.readNodeHeader(fieldId);
              const fieldName = plainText(fieldHeader.name).trim();
              const sortField = { type: "field", field: fieldId } as const;
              return (
                <Table.Head
                  key={fieldId}
                  onSort={
                    fieldName === "" ? undefined : () => toggleViewSort(replica, address, sortField, view.config.sort)
                  }
                  sort={fieldName === "" ? undefined : sortDirectionFor(view.config.sort, sortField)}
                >
                  {fieldName === "" ? (
                    <LineEditor
                      act={(action) => {
                        if (action === "undo") {
                          replica.undo();
                        } else if (action === "redo") {
                          replica.redo();
                        }
                      }}
                      edit={(delta) => replica.execute(editText, fieldId, delta)}
                      focus={undefined}
                      immediatePlaceholder
                      placeholder={t("outline.emptyHint")}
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
              candidateFields={candidateFields}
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
              <Table.Row interactive key={`${addressKey(row.line.parent)}/${row.key}`}>
                <Table.Cell>
                  <Outline.Root busy={closing} inset="inline">
                    <OutlineRow
                      actionContext={tree.actionContext}
                      ancestorPath={tableAncestorPath}
                      closing={closing}
                      focus={tree.focus}
                      hiddenTagId={queryTag}
                      interactions={tree.interactions.rowInteractions}
                      isTrashRoot={false}
                      onOpenNode={onOpenNode}
                      onResetGoal={tree.resetGoal}
                      onRestoreFromTrash={() => undefined}
                      onToggleExpand={tree.setExpanded}
                      pinFor={pinFor}
                      renderPlaceholder={tree.renderPlaceholder}
                      replica={replica}
                      row={row}
                      sessions={sessions}
                    />
                  </Outline.Root>
                </Table.Cell>
                {columns.map((fieldId) => (
                  <Table.Cell key={fieldId}>
                    <TableFieldCell
                      ancestorPath={tableAncestorPath}
                      closing={closing}
                      fieldId={fieldId}
                      itemAddress={row.line.node}
                      onOpenNode={onOpenNode}
                      onZoomOut={onZoomOut}
                      pinFor={pinFor}
                      replica={replica}
                      sessions={sessions}
                    />
                  </Table.Cell>
                ))}
                <Table.Cell />
              </Table.Row>
            ))
          )}
          {canAddRow && (
            <Table.Row>
              <Table.Cell colSpan={totalColumns}>
                <Outline.Root busy={closing} inset="inline">
                  {tree.renderPlaceholder(address, t("view.tableAddRow"))}
                </Outline.Root>
              </Table.Cell>
            </Table.Row>
          )}
        </Table.Body>
      </Table.Root>
      <OutlineOverlays
        interactions={tree.interactions}
        isSchemaRoot={false}
        onCreatedSupertag={() => undefined}
        replica={replica}
        sessions={sessions}
      />
    </>
  );
}
