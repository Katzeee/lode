// Purpose: Renders the generic LiveSearch Query Builder (vertical AND rail + embedded expression container outline + operator/tag/field quick-insert bar + human-readable summary) mounted on any Search node.

import { useMemo } from "react";
import { addressKey, type NodeAddress, type NodeId, type SearchClauseSpec } from "@lode/core/client";
import { Badge, Box, Button, Card, DropdownMenu, Flex, Icon, Outline, Separator, Text } from "@cairn/ui";
import { Hash, Plus, SlidersHorizontal, Sparkles } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { useNodeTreePane } from "./node-tree-context.tsx";
import { NodeView } from "./node-view-registry.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { extendPath, pathKeyOf, plainText, type NodePath } from "./workspace-helpers.ts";

type LiveSearchQueryEditorProps = Readonly<{
  replica: EditorWorkspace;
  searchNode: NodeAddress;
  searchPath: NodePath;
  open: boolean;
  closing: boolean;
  onClose: () => void;
}>;

export function LiveSearchQueryEditor({
  replica,
  searchNode,
  searchPath,
  open,
  closing,
  onClose,
}: LiveSearchQueryEditorProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const nodeKey = addressKey(searchNode);
  const query = useMemo(
    () => (open ? ({ kind: "liveSearchQuery", node: searchNode } as const) : undefined),
    [open, nodeKey],
  );
  const data = useEditorQuery(replica, query);

  if (!open || data === undefined || data.liveSearch === undefined) {
    return null;
  }
  const { liveSearch, expressionContainer, expressionContainerKey, expressionDescription: summary } = data;
  const publishedTags = data.publishedSupertags;
  const fieldMap = new Map<NodeId, string>();
  for (const entry of data.publishedFields) {
    fieldMap.set(entry.node, entry.name.trim() || t("nav.untitled"));
  }
  for (const entry of data.candidateFields) {
    if (!fieldMap.has(entry.id)) {
      fieldMap.set(entry.id, plainText(entry.header.name).trim() || t("nav.untitled"));
    }
  }
  const availableFields = [...fieldMap.entries()];

  const expressionPath =
    expressionContainer !== undefined && expressionContainerKey !== undefined
      ? extendPath(searchPath, expressionContainerKey)
      : undefined;

  const appendClause = (clause: SearchClauseSpec) => {
    void replica.dispatch({ kind: "appendSearchClause", node: searchNode, clause }).then((created) => {
      if (created !== undefined && created.containerKey !== undefined) {
        const containerPath = extendPath(searchPath, created.containerKey);
        const targetPath = pathKeyOf(extendPath(containerPath, created.key));
        pane.directFocus(created.node, 0, undefined, targetPath);
      }
    });
  };

  const handleStartEmptyExpression = () => {
    void replica.dispatch({ kind: "ensureSearchExpression", node: searchNode }).then(async (ensured) => {
      if (ensured === undefined) {
        return;
      }
      const created = await replica.dispatch({ kind: "create", parent: ensured.container });
      if (created !== undefined) {
        const containerPath = extendPath(searchPath, ensured.key);
        const targetPath = pathKeyOf(extendPath(containerPath, created.key));
        pane.directFocus(created.node, 0, undefined, targetPath);
      }
    });
  };

  return (
    <Box
      onKeyDown={(event) => {
        if (!event.nativeEvent.isComposing && event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
      py="2"
    >
      <Card size="sm" variant="muted">
        <Flex direction="column" gap="3">
          <Flex align="center" gap="2" justify="between" wrap="wrap">
            <Flex align="center" gap="2">
              <Badge size="sm" tone="neutral">
                {t("liveSearch.queryBuilder")}
              </Badge>
              <Text size="caption" tone="muted">
                {t("liveSearch.matchCount", liveSearch.matches.length)}
              </Text>
            </Flex>
            <Button disabled={closing} onClick={onClose} size="sm" variant="secondary">
              {t("liveSearch.done")}
            </Button>
          </Flex>

          <Flex align="stretch" gap="3">
            <Flex align="center" direction="column" gap="1">
              <Badge size="sm" tone="neutral">
                {t("liveSearch.addAnd")}
              </Badge>
              <Box flexGrow="1">
                <Separator orientation="vertical" />
              </Box>
            </Flex>
            <Box flexGrow="1" minWidth="0">
              {expressionContainer !== undefined && expressionPath !== undefined ? (
                <NodeView
                  forceViewType="outline"
                  inSearchExpression
                  inset="inline"
                  isTemplateOrConfig
                  node={expressionContainer}
                  nodePath={expressionPath}
                  showPlaceholder
                  title={t("liveSearch.queryBuilder")}
                />
              ) : (
                <Outline.Root inset="inline">
                  <Outline.Placeholder
                    disabled={closing}
                    label={t("outline.addNode")}
                    onActivate={handleStartEmptyExpression}
                  />
                </Outline.Root>
              )}
            </Box>
          </Flex>

          <Flex align="center" gap="1" wrap="wrap">
            <Button
              disabled={closing}
              onClick={() => appendClause({ type: "and", clauses: [{ type: "text", text: "" }] })}
              size="sm"
              variant="ghost"
            >
              <Icon glyph={Plus} size="xs" />
              {t("liveSearch.addAnd")}
            </Button>
            <Button
              disabled={closing}
              onClick={() => appendClause({ type: "or", clauses: [{ type: "text", text: "" }] })}
              size="sm"
              variant="ghost"
            >
              <Icon glyph={Plus} size="xs" />
              {t("liveSearch.addOr")}
            </Button>
            <Button
              disabled={closing}
              onClick={() => appendClause({ type: "not", clause: { type: "text", text: "" } })}
              size="sm"
              variant="ghost"
            >
              <Icon glyph={Plus} size="xs" />
              {t("liveSearch.addNot")}
            </Button>

            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button disabled={closing} size="sm" variant="ghost">
                  <Icon glyph={Sparkles} size="xs" />
                  {t("liveSearch.operators")}
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start">
                <DropdownMenu.Item onSelect={() => appendClause({ type: "childOf", parent: "parent" })}>
                  {t("liveSearch.opChildOfParent")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => appendClause({ type: "childOf", parent: "grandparent" })}>
                  {t("liveSearch.opChildOfGrandparent")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => appendClause({ type: "ownedBy", owner: "parent" })}>
                  {t("liveSearch.opOwnedByParent")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => appendClause({ type: "linksTo", target: "parent" })}>
                  {t("liveSearch.opLinksToParent")}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => appendClause({ type: "todo" })}>
                  {t("liveSearch.opTodo")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => appendClause({ type: "done", done: true })}>
                  {t("liveSearch.opDone")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => appendClause({ type: "done", done: false })}>
                  {t("liveSearch.opNotDone")}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => appendClause({ type: "text", text: "" })}>
                  {t("liveSearch.opText")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>

            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button disabled={closing} size="sm" variant="ghost">
                  <Icon glyph={Hash} size="xs" />
                  {t("liveSearch.tags")}
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start">
                {publishedTags.length === 0 ? (
                  <DropdownMenu.Item disabled>
                    <Text size="label" tone="muted">
                      {t("schema.noAvailableTags")}
                    </Text>
                  </DropdownMenu.Item>
                ) : (
                  publishedTags.map((entry) => (
                    <DropdownMenu.Item
                      key={entry.node}
                      onSelect={() => appendClause({ type: "supertag", tag: entry.node })}
                    >
                      <Icon glyph={Hash} size="xs" />
                      {t("outline.tag", entry.name)}
                    </DropdownMenu.Item>
                  ))
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Root>

            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <Button disabled={closing} size="sm" variant="ghost">
                  <Icon glyph={SlidersHorizontal} size="xs" />
                  {t("liveSearch.fields")}
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="start">
                {availableFields.length === 0 ? (
                  <DropdownMenu.Item disabled>
                    <Text size="label" tone="muted">
                      {t("view.columnsEmpty")}
                    </Text>
                  </DropdownMenu.Item>
                ) : (
                  availableFields.map(([fieldId, fieldName]) => (
                    <DropdownMenu.Sub key={fieldId}>
                      <DropdownMenu.SubTrigger>{fieldName}</DropdownMenu.SubTrigger>
                      <DropdownMenu.SubContent>
                        <DropdownMenu.Item
                          onSelect={() => appendClause({ type: "field", field: fieldId, match: { kind: "set" } })}
                        >
                          {t("liveSearch.fieldSet", fieldName)}
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          onSelect={() => appendClause({ type: "field", field: fieldId, match: { kind: "notSet" } })}
                        >
                          {t("liveSearch.fieldNotSet", fieldName)}
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelect={() => appendClause({ type: "hasField", field: fieldId })}>
                          {t("liveSearch.fieldHas", fieldName)}
                        </DropdownMenu.Item>
                      </DropdownMenu.SubContent>
                    </DropdownMenu.Sub>
                  ))
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </Flex>

          <Separator />

          <Text size="caption" tone="muted">
            {summary || t("liveSearch.summaryEmpty")}
          </Text>
        </Flex>
      </Card>
    </Box>
  );
}
