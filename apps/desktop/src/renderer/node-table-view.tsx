// Purpose: Renders any node or live search as a node-centric Table view where every row, cell, and trailing placeholder is a real node.

import { useEffect, useState } from "react";
import {
  addTag,
  addressKey,
  create,
  cycleDoneState,
  editText,
  sameAddress,
  setViewColumns,
  toggleDone,
  type NodeAddress,
  type NodeId,
  type NodeViewItems,
  type Workspace,
} from "@lode/core";
import { Box, Checkbox, Flex, Icon, Outline, Table, Text } from "@cairn/ui";
import { Hash } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type Focus } from "./line-editor.tsx";
import { TableAddColumnHead, TableFieldCell, TableRowMenu } from "./node-table-cell.tsx";
import {
  collectCandidateFields,
  LOCAL_VIEW_ACCOUNT,
  primarySupertagInQuery,
  sortDirectionFor,
  toggleViewSort,
} from "./node-view-helpers.ts";
import { resolveRowBulletHue } from "./supertag-hue.ts";
import { TagChips } from "./tag-chips.tsx";
import { plainText } from "./workspace-helpers.ts";

const TABLE_DRAFT_FOCUS_KEY = "__lode_table_draft__";

type NodeTableViewProps = Readonly<{
  replica: Workspace;
  address: NodeAddress;
  title: string;
  viewItems: NodeViewItems;
  closing: boolean;
  createRowSignal?: number;
  onOpenNode: (node: NodeAddress) => void;
}>;

export function NodeTableView({
  replica,
  address,
  title,
  viewItems,
  closing,
  createRowSignal = 0,
  onOpenNode,
}: NodeTableViewProps) {
  const { t } = useI18n();
  const [focus, setFocus] = useState<Focus>();
  const [draftOpen, setDraftOpen] = useState(false);
  const { view, items } = viewItems;
  const columns = view.config.columns ?? [];
  const columnSet = new Set(columns);
  const liveSearch = replica.readLiveSearch(address);
  const queryTag = liveSearch === undefined ? undefined : primarySupertagInQuery(liveSearch.query);
  const queryTagName =
    queryTag === undefined ? undefined : plainText(replica.readNodeHeader(queryTag).name).trim() || t("nav.untitled");
  const canAddRow = liveSearch === undefined || queryTag !== undefined;
  const candidateFields = collectCandidateFields(replica, address, viewItems, queryTag);

  useEffect(() => {
    setDraftOpen(false);
  }, [replica, address]);

  const startDraftRow = () => {
    setDraftOpen(true);
    setFocus((previous) => ({
      key: TABLE_DRAFT_FOCUS_KEY,
      offset: 0,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
  };

  useEffect(() => {
    if (createRowSignal > 0 && canAddRow) {
      startDraftRow();
    }
  }, [createRowSignal, canAddRow]);

  const materializeDraftRow = (delta: LineDelta[], caret: number) => {
    if (!delta.some((op) => "insert" in op && op.insert.length > 0)) {
      return;
    }
    const created =
      queryTag !== undefined ? replica.execute(create, replica.system.home) : replica.execute(create, address);
    if (created !== undefined) {
      replica.execute(editText, created, delta);
      if (queryTag !== undefined) {
        replica.execute(addTag, [created], queryTag);
      }
      setDraftOpen(false);
      setFocus((previous) => ({
        key: addressKey(created),
        offset: caret,
        sequence: (previous?.sequence ?? 0) + 1,
      }));
    }
  };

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
        {items.length === 0 && !draftOpen && !canAddRow ? (
          <Table.Row>
            <Table.Cell colSpan={totalColumns}>
              <Text size="label" tone="muted">
                {t("view.tableEmpty")}
              </Text>
            </Table.Cell>
          </Table.Row>
        ) : (
          items.map((item) => {
            const header = replica.readNodeHeader(item.address);
            const doneState = replica.readDoneState(item.address);
            const key = addressKey(item.address);
            const labelText = plainText(header.name).trim() || t("nav.untitled");
            const bulletHue = resolveRowBulletHue(item.address, header);
            const isSearchItem = replica.readLiveSearch(item.address) !== undefined;
            const visibleTags =
              queryTag === undefined ? header.tags : header.tags.filter((tag) => !sameAddress(tag.node, queryTag));
            const rowContextMenu = (
              <TableRowMenu address={address} closing={closing} item={item} onOpenNode={onOpenNode} replica={replica} />
            );
            return (
              <Table.Row interactive key={key}>
                <Table.Cell>
                  <Flex align="center" gap="2">
                    <Outline.Bullet
                      contextMenu={rowContextMenu}
                      hue={bulletHue}
                      label={item.link === "reference" ? t("outline.openReference") : t("outline.openNode")}
                      marker={header.isSupertag ? "tag" : isSearchItem ? "search" : "dot"}
                      onClick={() => onOpenNode(item.address)}
                      reference={item.link === "reference"}
                    />
                    {doneState.showCheckbox && (
                      <Checkbox
                        aria-label={t("done.checkboxLabel", labelText)}
                        checked={doneState.isDone}
                        disabled={closing}
                        onCheckedChange={() => void replica.execute(toggleDone, item.address)}
                        size="sm"
                      />
                    )}
                    <Box flexGrow="1" minWidth="0">
                      <Flex align="center" gap="1" wrap="wrap">
                        <LineEditor
                          act={(action) => {
                            if (action === "cycle-done") {
                              replica.execute(cycleDoneState, item.address);
                            } else if (action === "zoom-in") {
                              onOpenNode(item.address);
                            } else if (action === "undo") {
                              replica.undo();
                            } else if (action === "redo") {
                              replica.redo();
                            }
                          }}
                          edit={(delta) => replica.execute(editText, item.address, delta)}
                          focus={focus?.key === key ? focus : undefined}
                          inline={visibleTags.length > 0}
                          placeholder={t("nav.untitled")}
                          runs={header.name}
                          writable={!closing && header.canEditName}
                        />
                        {visibleTags.length > 0 && (
                          <TagChips
                            canRemove={header.canRemoveTags}
                            closing={closing}
                            host={item.address}
                            onOpenNode={onOpenNode}
                            replica={replica}
                            tags={visibleTags}
                          />
                        )}
                      </Flex>
                    </Box>
                  </Flex>
                </Table.Cell>
                {columns.map((fieldId) => (
                  <Table.Cell key={fieldId}>
                    <TableFieldCell
                      closing={closing}
                      fieldId={fieldId}
                      item={item}
                      onOpenNode={onOpenNode}
                      replica={replica}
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
              {draftOpen ? (
                <Flex align="center" gap="2">
                  <Outline.Bullet placeholder />
                  <Box flexGrow="1" minWidth="0">
                    <LineEditor
                      act={(action) => {
                        if (action === "escape") {
                          setDraftOpen(false);
                        }
                      }}
                      edit={(delta, caret) => materializeDraftRow(delta, caret)}
                      focus={focus?.key === TABLE_DRAFT_FOCUS_KEY ? focus : undefined}
                      onBlur={() => setDraftOpen(false)}
                      placeholder={t("outline.emptyHint")}
                      runs={[]}
                      writable={!closing}
                    />
                  </Box>
                </Flex>
              ) : (
                <Outline.Bullet
                  label={t("view.tableAddRow")}
                  onClick={closing ? undefined : startDraftRow}
                  placeholder
                />
              )}
            </Table.Cell>
          </Table.Row>
        )}
      </Table.Body>
    </Table.Root>
  );
}
