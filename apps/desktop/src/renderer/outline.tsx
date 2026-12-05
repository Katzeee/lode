// Purpose: Presents any workspace node as an editable outline tree with real breadcrumbs and keyboard routing.

import { useState, type KeyboardEvent, type ReactNode } from "react";
import {
  addressKey,
  create,
  deleteOccurrence,
  editLineText,
  enter,
  indent,
  mergeBackward,
  mergeForward,
  outdent,
  type NodeAddress,
  type Workspace,
} from "@lode/core";
import { Badge, Breadcrumbs, Callout, Outline, Page } from "@cairn/ui";
import { useI18n } from "../i18n/react.tsx";
import { nodeDisplayLabel } from "./journal-format.ts";
import { LineEditor, type Focus, type LineAction, type LineRange } from "./line-editor.tsx";
import { OutlinePageBar } from "./outline-header.tsx";
import type { SaveStatus } from "./session.ts";
import { buildOutlineTree, plainText, type TreeRow } from "./workspace-helpers.ts";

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
  const [expandedOverrides, setExpandedOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map());

  const directFocus = (node: NodeAddress, offset: number) => {
    setFocus((previous) => ({ key: addressKey(node), offset, sequence: (previous?.sequence ?? 0) + 1 }));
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
  const add = () => {
    const node = replica.execute(create, root);
    if (node !== undefined) {
      directFocus(node, 0);
    }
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

  function act(action: LineAction, row: TreeRow, range: LineRange): void {
    const { line, key, grandparent, previousSibling, expanded } = row;
    const index = visibleIndex.get(key) ?? -1;
    switch (action) {
      case "enter": {
        const node = replica.execute(enter, line, range, expanded);
        if (node !== undefined) {
          directFocus(node, 0);
        }
        break;
      }
      case "escape":
        break;
      case "indent":
        if (replica.execute(indent, line)) {
          if (previousSibling !== undefined) {
            setExpanded(addressKey(previousSibling.node), true);
          }
          directFocus(line.node, range.start);
        }
        break;
      case "outdent":
        if (grandparent !== undefined && replica.execute(outdent, line, grandparent)) {
          directFocus(line.node, range.start);
        }
        break;
      case "backspace-start": {
        const previous = index > 0 ? visible[index - 1] : undefined;
        if (plainText(line.name) === "" && !line.hasChildren) {
          const target = previous ?? visible[index + 1];
          const caret = previous === undefined ? 0 : plainText(previous.line.name).length;
          if (replica.execute(deleteOccurrence, line) && target !== undefined) {
            directFocus(target.line.node, caret);
          }
          break;
        }
        if (previous !== undefined) {
          const caret = plainText(previous.line.name).length;
          if (replica.execute(mergeBackward, line, previous.line.node)) {
            directFocus(previous.line.node, caret);
          }
        }
        break;
      }
      case "delete-end": {
        const next = index >= 0 ? visible[index + 1] : undefined;
        if (next !== undefined && replica.execute(mergeForward, line, next.line.node, expanded)) {
          directFocus(line.node, range.start);
        }
        break;
      }
      case "move-up": {
        const previous = index > 0 ? visible[index - 1] : undefined;
        if (previous !== undefined) {
          directFocus(previous.line.node, range.start);
        }
        break;
      }
      case "move-down": {
        const next = index >= 0 ? visible[index + 1] : undefined;
        if (next !== undefined) {
          directFocus(next.line.node, range.start);
        }
        break;
      }
      case "expand":
        if (line.hasChildren) {
          setExpanded(key, true);
        }
        break;
      case "collapse":
        if (line.hasChildren && expanded) {
          setExpanded(key, false);
        }
        break;
      case "undo":
      case "redo":
        history(action);
        break;
    }
  }

  function renderRow(row: TreeRow): ReactNode {
    const { line, key, depth, expanded, children } = row;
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
            act={(action, range) => act(action, row, range)}
            edit={(delta) => {
              replica.execute(editLineText, line, delta);
            }}
            focus={focus?.key === key ? focus : undefined}
            runs={line.name}
            writable={!closing}
          />
        }
        depth={depth}
        expandLabel={t("outline.expandNode")}
        expanded={expanded}
        hasChildren={line.hasChildren}
        key={`${addressKey(line.parent)}/${key}`}
        onBulletClick={() => (line.kind === "journal" ? onOpenToday() : onOpenNode(line.node))}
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
          onOpenNode={onOpenNode}
          onOpenToday={onOpenToday}
          onTogglePin={onTogglePin}
          pinned={pinned}
          replica={replica}
          root={root}
          title={title}
        />
        <Page.Content>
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
            <Outline.Placeholder disabled={closing} label={t("outline.addNode")} onActivate={add} />
          </Outline.Root>
        </Page.Content>
      </Page.Root>
    </div>
  );
}
