// Purpose: Renders the registered "outline" NodeView backed by the pane's shared NodeTreeContext, multi-selection, hidden-field strip, and drag-box selection.

import { useMemo } from "react";
import { addressKey } from "@lode/core/client";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { HiddenFieldsSection } from "./hidden-fields-section.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import type { NodeViewProps } from "./node-view-registry.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { useEditorQuery } from "./use-editor-query.ts";
import { useOutlineTree } from "./use-outline-tree.tsx";
import { pathKeyOf } from "./workspace-helpers.ts";

export function NodeOutlineView({
  node,
  nodePath,
  title,
  viewItems,
  inset = "gutter",
  excludeFieldDefinitions,
  inTableCell = false,
  inFieldValue = false,
  isTemplateOrConfig = false,
  inSearchExpression = false,
  showPlaceholder = true,
}: NodeViewProps) {
  const { t } = useI18n();
  const pane = useNodeTreePane();
  const { replica, closing } = pane;
  const nodeKey = addressKey(node);
  const metaQuery = useMemo(
    () => (inFieldValue ? undefined : ({ kind: "nodeOutlineMeta", node } as const)),
    [inFieldValue, nodeKey],
  );
  const meta = useEditorQuery(replica, metaQuery);
  const effectiveSearchExpression = inSearchExpression || (meta?.isInsideSearchExpression ?? false);
  const effectiveTemplateOrConfig =
    isTemplateOrConfig || effectiveSearchExpression || (meta?.header.isSupertag ?? false);
  const tree = useOutlineTree({
    root: node,
    rootPath: nodePath,
    viewItems,
    excludeFieldDefinitions,
    inTableCell,
    inFieldValue,
    inSearchExpression: effectiveSearchExpression,
    suppressHiddenFields: inFieldValue,
  });

  return (
    <Outline.Root
      busy={closing}
      inset={inset}
      label={title === undefined ? undefined : t("outline.region", title)}
      onMouseDown={inTableCell || inFieldValue ? undefined : tree.onRootMouseDown}
      ref={tree.rootRef}
    >
      <HiddenFieldsSection closing={closing} hiddenItems={tree.hiddenRoots} parentPathKey={pathKeyOf(nodePath)} />
      {tree.roots.map((row) => (
        <OutlineRow
          actionContextRef={tree.actionContextRef}
          inSearchExpression={effectiveSearchExpression}
          inTableCell={inTableCell}
          interactions={tree.rowInteractions}
          isTemplateOrConfig={effectiveTemplateOrConfig}
          key={row.pathKey}
          renderPlaceholder={tree.renderPlaceholder}
          row={row}
          selection={tree.selection}
        />
      ))}
      {showPlaceholder && tree.showsChildInput && tree.renderPlaceholder(node, nodePath)}
    </Outline.Root>
  );
}
