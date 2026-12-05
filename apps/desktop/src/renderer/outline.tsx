// Purpose: Presents any workspace node as an editable outline tree with lazy placeholder creation, real breadcrumbs, and keyboard routing.

import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { addressKey, create, editLineText, editText, type NodeAddress, type Workspace } from "@lode/core";
import { Badge, Breadcrumbs, Callout, Outline, Page } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { nodeDisplayLabel } from "./journal-format.ts";
import type { LineDelta } from "./line-document.ts";
import { LineEditor, type Focus, type LineAction } from "./line-editor.tsx";
import { runOutlineAction } from "./outline-actions.ts";
import { JournalNavigator, OutlinePageBar } from "./outline-header.tsx";
import type { SaveStatus } from "./session.ts";
import { buildOutlineTree, plainText, type TreeRow } from "./workspace-helpers.ts";

const draftKey = "__lode_draft_placeholder__";

type OutlinePageProps = Readonly<{
  replica: Workspace;
  root: NodeAddress;
  status: SaveStatus;
  closing: boolean;
  pinned: boolean;
  onTogglePin: (() => void) | undefined;
  onOpenNode: (node: NodeAddress) => void;
  onOpenToday: () => void;
}>;

export function OutlinePage({
  replica,
  root,
  status,
  closing,
  pinned,
  onTogglePin,
  onOpenNode,
  onOpenToday,
}: OutlinePageProps) {
  const { locale, t } = useI18n();
  const [focus, setFocus] = useState<Focus>();
  const [draftActive, setDraftActive] = useState(false);
  const [expandedOverrides, setExpandedOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  useEffect(() => {
    setDraftActive(false);
  }, [replica, root]);

  const directFocus = (node: NodeAddress, offset: number) => {
    setFocus((previous) => ({ key: addressKey(node), offset, sequence: (previous?.sequence ?? 0) + 1 }));
  };
  const activateDraft = () => {
    setDraftActive(true);
    setFocus((previous) => ({ key: draftKey, offset: 0, sequence: (previous?.sequence ?? 0) + 1 }));
  };
  const setExpanded = (key: string, open: boolean) => {
    setExpandedOverrides((current) => {
      if (current.get(key) === open) {
        return current;
      }
      const next = new Map(current);
      next.set(key, open);
      return next;
    });
  };
  const history = (action: "undo" | "redo") => {
    if (action === "undo") {
      replica.undo();
    } else {
      replica.redo();
    }
  };
  const keyboardHistory = (event: KeyboardEvent) => {
    if (closing || event.defaultPrevented || event.nativeEvent.isComposing || !(event.ctrlKey || event.metaKey)) {
      return;
    }
    const key = event.key.toLowerCase();
    if (key === "z" || key === "y") {
      event.preventDefault();
      history(key === "y" || event.shiftKey ? "redo" : "undo");
    }
  };

  const title = nodeDisplayLabel(replica, root, locale, t);
  const ancestors = [...replica.readAncestors(root)].reverse();
  const breadcrumbItems =
    ancestors.length === 0
      ? []
      : [
          ...ancestors.map((ancestor) => ({
            label: nodeDisplayLabel(replica, ancestor, locale, t, "compact"),
            onSelect: () => onOpenNode(ancestor),
          })),
          { label: title, current: true },
        ];

  const { roots, visible } = buildOutlineTree(replica, root, expandedOverrides);
  const visibleIndex = new Map(visible.map((row, index) => [row.key, index]));
  const actionContext = { replica, visible, visibleIndex, directFocus, setExpanded, history };

  const materializeDraft = (delta: LineDelta[], caret: number) => {
    const inserted = delta.some((op) => "insert" in op && op.insert.length > 0);
    if (!inserted) {
      return;
    }
    const node = replica.execute(create, root);
    if (node !== undefined) {
      replica.execute(editText, node, delta);
      setDraftActive(false);
      directFocus(node, caret);
    }
  };

  const actDraft = (action: LineAction) => {
    if (action === "escape") {
      setDraftActive(false);
    } else if (action === "backspace-start" || action === "move-up") {
      setDraftActive(false);
      const last = visible.at(-1);
      if (last !== undefined) {
        directFocus(last.line.node, plainText(last.line.name).length);
      }
    } else if (action === "undo" || action === "redo") {
      history(action);
    }
  };

  function renderRow(row: TreeRow): ReactNode {
    const { line, key, depth, expanded, children } = row;
    const isJournalNode = line.kind === "journal" || line.kind === "journalPart";
    const rowRuns =
      line.kind === "journalPart" ? [{ text: nodeDisplayLabel(replica, line.node, locale, t, "compact") }] : line.name;
    const tags =
      line.tags.length === 0 ? undefined : (
        <>
          {line.tags.map((tag) => (
            <Badge key={addressKey(tag.node)} size="sm">
              {t("outline.tag", plainText(tag.name))}
            </Badge>
          ))}
        </>
      );
    return (
      <Outline.Item
        bulletLabel={t("outline.openNode")}
        collapseLabel={t("outline.collapseNode")}
        content={
          <LineEditor
            act={(action, range) => runOutlineAction(action, row, range, actionContext)}
            edit={(delta) => {
              replica.execute(editLineText, line, delta);
            }}
            focus={focus?.key === key ? focus : undefined}
            runs={rowRuns}
            writable={!closing && !isJournalNode}
          />
        }
        depth={depth}
        expandLabel={t("outline.expandNode")}
        expanded={expanded}
        hasChildren={line.hasChildren}
        key={`${addressKey(line.parent)}/${key}`}
        onBulletClick={() => onOpenNode(line.node)}
        onToggleExpand={line.hasChildren ? () => setExpanded(key, !expanded) : undefined}
        reference={line.link === "reference"}
        trailing={tags}
      >
        {children.length > 0 ? children.map(renderRow) : undefined}
      </Outline.Item>
    );
  }

  return (
    <div onKeyDown={keyboardHistory}>
      <Page.Root width="standard">
        <OutlinePageBar
          closing={closing}
          onHistory={history}
          onTogglePin={onTogglePin}
          pinned={pinned}
          replica={replica}
          root={root}
          title={title}
        />
        <Page.Content>
          <JournalNavigator
            closing={closing}
            onOpenNode={onOpenNode}
            onOpenToday={onOpenToday}
            replica={replica}
            root={root}
          />
          {breadcrumbItems.length > 0 && <Breadcrumbs items={breadcrumbItems} />}
          {!status.connected && (
            <Callout.Root role="status" tone="warning">
              <Callout.Body>
                <Callout.Text>{t("outline.disconnectedNotice")}</Callout.Text>
              </Callout.Body>
            </Callout.Root>
          )}
          <Outline.Root busy={closing} label={t("outline.region", title)}>
            {roots.map(renderRow)}
            {draftActive ? (
              <Outline.Item
                content={
                  <LineEditor
                    act={actDraft}
                    deferDuringComposition
                    edit={materializeDraft}
                    focus={focus?.key === draftKey ? focus : undefined}
                    onBlur={() => setDraftActive(false)}
                    runs={[]}
                    writable={!closing}
                  />
                }
                depth={0}
              />
            ) : (
              <Outline.Placeholder disabled={closing} label={t("outline.addNode")} onActivate={activateDraft} />
            )}
          </Outline.Root>
        </Page.Content>
      </Page.Root>
    </div>
  );
}
