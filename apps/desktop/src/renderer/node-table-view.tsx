// Purpose: Renders the registered "table" NodeView whose rows reuse OutlineRow (with selection and Command Registry menus) and field cells delegate to <NodeView>.

import { useEffect, useRef } from "react";
import {
  addTag,
  create,
  editText,
  isProjected,
  setViewColumns,
  type NodeId,
  type OutlineNameRun,
  type OutlineRow as CoreOutlineRow,
  type Workspace,
} from "@lode/core";
import { Flex, Icon, Outline, Table, Text } from "@cairn/ui";
import { Hash } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { PageHeaderTarget } from "./commands/types.ts";
import { LineEditor } from "./line-editor.tsx";
import { TableAddColumnHead, TableFieldCell } from "./node-table-cell.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { collectCandidateFields, sortDirectionFor, toggleViewSort, viewAccountFor } from "./node-view-helpers.ts";
import type { NodeViewProps } from "./node-view-registry.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { useOutlineTree } from "./use-outline-tree.tsx";
import { useHeaderCommandSurface } from "./use-page-command-context.ts";
import { pathKeyOf, plainText } from "./workspace-helpers.ts";

type BlankColumnHeaderEditorProps = Readonly<{
  replica: Workspace;
  fieldId: NodeId;
  runs: readonly OutlineNameRun[];
  writable: boolean;
}>;

function BlankColumnHeaderEditor({ replica, fieldId, runs, writable }: BlankColumnHeaderEditorProps) {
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
  const viewAccount = viewAccountFor(replica);
  const viewItems = providedViewItems ?? replica.readViewItems(node, viewAccount);
  const { view } = viewItems;
  const columns = view.config.columns ?? [];
  const columnSet = new Set(columns);
  const liveSearch = replica.readLiveSearch(node);
  const queryTag = liveSearch?.primarySupertag;
  const queryTagName =
    queryTag === undefined ? undefined : plainText(replica.readNodeHeader(queryTag).name).trim() || t("nav.untitled");
  const canAddRow = liveSearch === undefined || queryTag !== undefined;
  const resolveCandidateFields = () => collectCandidateFields(replica, node, viewItems, queryTag);
  const resolvedTitle = title ?? (plainText(replica.readNodeHeader(node).name).trim() || t("nav.untitled"));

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
            {columns.map((fieldId) => {
              const fieldHeader = replica.readNodeHeader(fieldId);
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
            tree.roots.map((row) => {
              const tuplesByField = new Map<NodeId, CoreOutlineRow>();
              if (columns.length > 0) {
                for (const child of replica.readOutline(row.line.node).rows) {
                  if (
                    child.kind === "tuple" &&
                    child.definition !== undefined &&
                    !isProjected(child.definition) &&
                    !tuplesByField.has(child.definition)
                  ) {
                    tuplesByField.set(child.definition, child);
                  }
                }
              }
              return (
                <Table.Row interactive key={row.pathKey} onFocusCapture={() => tree.onRowFocus(row)}>
                  <Table.Cell minWidth="lg">
                    <Outline.Root busy={closing} inset="inline">
                      <OutlineRow
                        actionContextRef={tree.actionContextRef}
                        inTable
                        interactions={tree.rowInteractions}
                        renderPlaceholder={tree.renderPlaceholder}
                        row={row}
                        selection={tree.selection}
                      />
                    </Outline.Root>
                  </Table.Cell>
                  {columns.map((fieldId) => (
                    <Table.Cell key={fieldId} minWidth="sm">
                      <TableFieldCell
                        fieldId={fieldId}
                        itemAddress={row.line.node}
                        rowPath={row.path}
                        tupleRow={tuplesByField.get(fieldId)}
                      />
                    </Table.Cell>
                  ))}
                  <Table.Cell />
                </Table.Row>
              );
            })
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
