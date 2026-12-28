// Purpose: Renders a derived config container's Outliner when populated or a single domain-scoped placeholder when absent or empty.

import type { NodeAddress } from "@lode/core/client";
import { Outline, type OutlineInset } from "@cairn/ui";
import { NodeView } from "./node-view-registry.tsx";
import { extendPath, type NodePath } from "./workspace-helpers.ts";

type DerivedContainerOutlineProps = Readonly<{
  container?: NodeAddress;
  containerKey?: string;
  hasRows: boolean;
  parentPath: NodePath;
  title: string;
  emptyPlaceholderLabel: string;
  onActivateEmpty: () => void;
  showTrailingPlaceholder?: boolean;
  inset?: OutlineInset;
  inSearchExpression?: boolean;
  closing: boolean;
}>;

export function DerivedContainerOutline({
  container,
  containerKey,
  hasRows,
  parentPath,
  title,
  emptyPlaceholderLabel,
  onActivateEmpty,
  showTrailingPlaceholder = true,
  inset,
  inSearchExpression = false,
  closing,
}: DerivedContainerOutlineProps) {
  if (container !== undefined && containerKey !== undefined && hasRows) {
    return (
      <NodeView
        forceViewType="outline"
        inSearchExpression={inSearchExpression}
        inset={inset}
        isTemplateOrConfig
        node={container}
        nodePath={extendPath(parentPath, containerKey)}
        showPlaceholder={showTrailingPlaceholder}
        title={title}
      />
    );
  }
  return (
    <Outline.Root inset={inset} label={title}>
      <Outline.Placeholder disabled={closing} label={emptyPlaceholderLabel} onActivate={onActivateEmpty} />
    </Outline.Root>
  );
}
