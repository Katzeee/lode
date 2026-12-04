// Purpose: Presents Home as an editable outline tree using Cairn Outline and routes keyboard actions to core commands.

import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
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
  type OutlineNameRun,
  type OutlineRow,
  type Workspace,
} from "@lode/core";
import { Badge, Callout, Outline, Page, PageBar } from "@cairn/ui";
import { Redo2, Undo2 } from "lucide-react";
import { useI18n } from "../i18n/react.tsx";
import { LineEditor, type Focus, type LineAction, type LineRange } from "./line-editor.tsx";
import type { SaveStatus } from "./session.ts";

type TreeRow = {
  line: OutlineRow;
  key: string;
  depth: number;
  grandparent: NodeAddress | undefined;
  previousSibling: OutlineRow | undefined;
  expanded: boolean;
  children: TreeRow[];
};

function plainText(runs: readonly OutlineNameRun[]): string {
  return runs.map((run) => run.text).join("");
}

function buildOutlineTree(
  replica: Workspace,
  root: NodeAddress,
  collapsed: ReadonlySet<string>,
): { roots: TreeRow[]; visible: TreeRow[] } {
  const visible: TreeRow[] = [];
  const path = new Set<string>();

  function visit(parent: NodeAddress, depth: number, grandparent?: NodeAddress): TreeRow[] {
    const parentKey = addressKey(parent);
    path.add(parentKey);
    const lines = replica.readOutline(parent).rows;
    const rows: TreeRow[] = [];
    for (const [index, line] of lines.entries()) {
      const key = addressKey(line.node);
      const expanded = line.hasChildren && !collapsed.has(key) && !path.has(key);
      const row: TreeRow = {
        line,
        key,
        depth,
        grandparent,
        previousSibling: index > 0 ? lines[index - 1] : undefined,
        expanded,
        children: [],
      };
      rows.push(row);
      visible.push(row);
      if (expanded) {
        row.children = visit(line.node, depth + 1, parent);
      }
    }
    path.delete(parentKey);
    return rows;
  }

  return { roots: visit(root, 0), visible };
}

export function Home({ replica, status, closing }: { replica: Workspace; status: SaveStatus; closing: boolean }) {
  const { t } = useI18n();
  const [, revise] = useState(0);
  const [focus, setFocus] = useState<Focus>();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const home = replica.system.home;

  useEffect(() => replica.subscribeChanges(() => revise((revision) => revision + 1)), [replica]);

  const directFocus = (node: NodeAddress, offset: number) => {
    setFocus((previous) => ({ key: addressKey(node), offset, sequence: (previous?.sequence ?? 0) + 1 }));
  };
  const setExpanded = (key: string, open: boolean) => {
    setCollapsed((current) => {
      if (open ? !current.has(key) : current.has(key)) {
        return current;
      }
      const next = new Set(current);
      if (open) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };
  const add = () => {
    const node = replica.execute(create, home);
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

  const title = plainText(replica.readNodeHeader(home).name);
  const { roots, visible } = buildOutlineTree(replica, home, collapsed);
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
        key={`${addressKey(line.parent)}/${key}`}
        collapseLabel={t("outline.collapseNode")}
        content={
          <LineEditor
            runs={line.name}
            focus={focus?.key === key ? focus : undefined}
            writable={!closing}
            edit={(delta) => {
              replica.execute(editLineText, line, delta);
            }}
            act={(action, range) => act(action, row, range)}
          />
        }
        depth={depth}
        expandLabel={t("outline.expandNode")}
        expanded={expanded}
        hasChildren={line.hasChildren}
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
      <Page.Root id="home" width="standard">
        <PageBar.Root titleDisplay="large">
          <PageBar.Title>{title}</PageBar.Title>
          <PageBar.Action
            disabled={closing || !replica.canUndo()}
            icon={Undo2}
            label={t("outline.undo")}
            onSelect={() => history("undo")}
            priority="secondary"
          />
          <PageBar.Action
            disabled={closing || !replica.canRedo()}
            icon={Redo2}
            label={t("outline.redo")}
            onSelect={() => history("redo")}
            priority="secondary"
          />
        </PageBar.Root>
        <Page.Content>
          {!status.connected && (
            <Callout.Root tone="warning" role="status">
              <Callout.Body>
                <Callout.Text>{t("outline.disconnectedNotice")}</Callout.Text>
              </Callout.Body>
            </Callout.Root>
          )}
          <Outline.Root busy={closing} label={t("outline.homeRegion")}>
            {roots.map(renderRow)}
            <Outline.Placeholder disabled={closing} label={t("outline.addNode")} onActivate={add} />
          </Outline.Root>
        </Page.Content>
      </Page.Root>
    </div>
  );
}
