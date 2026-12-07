// Purpose: Renders any node or live search as an editable Table view using Cairn Table and Lode's inline LineEditor, TagChips, and Checkbox controls.

import { useEffect, useState } from "react";
import {
  addTag,
  addressKey,
  create,
  cycleDoneState,
  editText,
  sameAddress,
  toggleDone,
  type NodeAddress,
  type NodeViewItems,
  type Workspace,
} from "@lode/core";
import { Box, Button, Checkbox, Flex, Icon, IconButton, Table, Text } from "@cairn/ui";
import { ArrowUpRight, Plus } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type Focus } from "./line-editor.tsx";
import { TableFieldCell } from "./node-table-cell.tsx";
import { primarySupertagInQuery, sortDirectionFor, toggleViewSort } from "./node-view-helpers.ts";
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
  const liveSearch = replica.readLiveSearch(address);
  const queryTag = liveSearch === undefined ? undefined : primarySupertagInQuery(liveSearch.query);
  const canAddRow = liveSearch === undefined || queryTag !== undefined;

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

  return (
    <Flex direction="column" gap="2">
      <Table.Root label={t("view.tableLabel", title)} size="sm" stickyHeader>
        <Table.Header>
          <Table.Row>
            <Table.Head
              onSort={() => toggleViewSort(replica, address, { type: "name" }, view.config.sort)}
              sort={sortDirectionFor(view.config.sort, { type: "name" })}
            >
              {t("view.tableNameColumn")}
            </Table.Head>
            {columns.map((fieldId) => {
              const fieldName = plainText(replica.readNodeHeader(fieldId).name).trim() || t("nav.untitled");
              const sortField = { type: "field", field: fieldId } as const;
              return (
                <Table.Head
                  key={fieldId}
                  onSort={() => toggleViewSort(replica, address, sortField, view.config.sort)}
                  sort={sortDirectionFor(view.config.sort, sortField)}
                >
                  {fieldName}
                </Table.Head>
              );
            })}
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {items.length === 0 && !draftOpen ? (
            <Table.Row>
              <Table.Cell colSpan={columns.length + 1}>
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
              const visibleTags =
                queryTag === undefined ? header.tags : header.tags.filter((tag) => !sameAddress(tag.node, queryTag));
              return (
                <Table.Row interactive key={key}>
                  <Table.Cell>
                    <Flex align="center" gap="2">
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
                      <Table.RowActions>
                        <IconButton
                          aria-label={t("outline.openNode")}
                          onClick={() => onOpenNode(item.address)}
                          size="sm"
                          variant="ghost"
                        >
                          <Icon glyph={ArrowUpRight} size="xs" />
                        </IconButton>
                      </Table.RowActions>
                    </Flex>
                  </Table.Cell>
                  {columns.map((fieldId) => (
                    <Table.Cell key={fieldId}>
                      <TableFieldCell closing={closing} fieldId={fieldId} item={item} replica={replica} />
                    </Table.Cell>
                  ))}
                </Table.Row>
              );
            })
          )}
          {draftOpen && (
            <Table.Row>
              <Table.Cell colSpan={columns.length + 1}>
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
              </Table.Cell>
            </Table.Row>
          )}
        </Table.Body>
      </Table.Root>
      {canAddRow && (
        <Flex justify="start">
          <Button disabled={closing} onClick={startDraftRow} size="sm" variant="ghost">
            <Icon glyph={Plus} size="xs" />
            {t("view.tableAddRow")}
          </Button>
        </Flex>
      )}
    </Flex>
  );
}
