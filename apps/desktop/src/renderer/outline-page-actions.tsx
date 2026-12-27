// Purpose: Renders the trailing title actions (live-search query toggle and NodeViewMenu) for OutlinePage.

import type { EffectiveNodeView, NodeAddress, NodeId } from "@lode/core/client";
import { Button, Flex, Icon } from "@cairn/ui";
import { SlidersHorizontal } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import type { EditorWorkspace } from "./editor-workspace.ts";
import { NodeViewMenu } from "./node-view-menu.tsx";

export type OutlinePageTitleActionsProps = Readonly<{
  replica: EditorWorkspace;
  root: NodeAddress;
  isSearchPage: boolean;
  queryEditorOpen: boolean;
  onToggleQueryEditor: () => void;
  view: EffectiveNodeView | undefined;
  viewKey: string;
  candidateFields: readonly NodeId[];
  closing: boolean;
}>;

export function OutlinePageTitleActions({
  replica,
  root,
  isSearchPage,
  queryEditorOpen,
  onToggleQueryEditor,
  view,
  viewKey,
  candidateFields,
  closing,
}: OutlinePageTitleActionsProps) {
  const { t } = useI18n();
  return (
    <Flex align="center" gap="1">
      {isSearchPage && (
        <Button
          disabled={closing}
          onClick={onToggleQueryEditor}
          size="sm"
          variant={queryEditorOpen ? "secondary" : "ghost"}
        >
          <Icon glyph={SlidersHorizontal} size="xs" />
          {queryEditorOpen ? t("liveSearch.hideQuery") : t("liveSearch.editQuery")}
        </Button>
      )}
      {view !== undefined && (
        <NodeViewMenu
          address={root}
          candidateFields={candidateFields}
          closing={closing}
          replica={replica}
          view={view}
          viewKey={viewKey}
        />
      )}
    </Flex>
  );
}
