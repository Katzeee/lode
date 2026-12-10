// Purpose: Renders the registered "outline" NodeView backed by the pane's shared NodeTreeContext, multi-selection, hidden-field strip, and drag-box selection.

import { addressKey } from "@lode/core";
import { Outline } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { partitionHiddenFields } from "./field-helpers.ts";
import { HiddenFieldsSection } from "./hidden-fields-section.tsx";
import { useNodeTreePane } from "./node-tree-context.tsx";
import type { NodeViewProps } from "./node-view-registry.tsx";
import { OutlineRow } from "./outline-row.tsx";
import { useOutlineTree } from "./use-outline-tree.tsx";
import { useWorkspaceRead } from "./use-workspace-read.ts";
import { pathKeyOf } from "./workspace-helpers.ts";

export function NodeOutlineView({
  node,
  nodePath,
  title,
  viewItems,
  inset = "gutter",
  defaultCollapseTopLevel = false,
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
  const tree = useOutlineTree({
    root: node,
    rootPath: nodePath,
    viewItems,
    defaultCollapseTopLevel,
    excludeFieldDefinitions,
    inTableCell,
  });

  const { effectiveSearchExpression, effectiveTemplateOrConfig } = useWorkspaceRead(
    replica,
    () => {
      const inSearch = inSearchExpression || replica.isInsideSearchExpression(node);
      return {
        effectiveSearchExpression: inSearch,
        effectiveTemplateOrConfig: isTemplateOrConfig || inSearch || replica.readNodeHeader(node).isSupertag,
      };
    },
    [addressKey(node), inSearchExpression, isTemplateOrConfig],
    (a, b) =>
      a.effectiveSearchExpression === b.effectiveSearchExpression &&
      a.effectiveTemplateOrConfig === b.effectiveTemplateOrConfig,
  );
  const { visible: visibleRoots, hidden: hiddenRoots } = partitionHiddenFields(
    replica,
    tree.roots,
    effectiveTemplateOrConfig,
    pane.revealedHiddenFields,
  );

  return (
    <Outline.Root
      busy={closing}
      inset={inset}
      label={title === undefined ? undefined : t("outline.region", title)}
      onMouseDown={inTableCell || inFieldValue ? undefined : tree.onRootMouseDown}
      ref={tree.rootRef}
    >
      <HiddenFieldsSection closing={closing} hiddenRows={hiddenRoots} parentPathKey={pathKeyOf(nodePath)} />
      {visibleRoots.map((row) => (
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
      {showPlaceholder && tree.offersChildInput && tree.renderPlaceholder(node, nodePath)}
    </Outline.Root>
  );
}
