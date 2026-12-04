// Purpose: Presents Home as an editable tree and translates outline keyboard actions into core commands.

import { useEffect, useState, type KeyboardEvent } from "react";
import {
  addressKey,
  create,
  editLineText,
  enter,
  indent,
  outdent,
  type NodeAddress,
  type OutlineRow,
  type Workspace,
} from "@lode/core";
import { Button, Callout, IconButton, Page, PageBar, Text } from "@cairn/ui";
import { Plus, Redo2, Undo2 } from "lucide-react";
import { LineEditor, type Focus, type LineAction, type LineRange } from "./line-editor.tsx";
import type { SaveStatus } from "./session.ts";

type VisibleRow = {
  line: OutlineRow;
  level: number;
  grandparent: NodeAddress | undefined;
};

function visibleRows(replica: Workspace): VisibleRow[] {
  const rows: VisibleRow[] = [];
  const path = new Set<string>();
  function visit(parent: NodeAddress, grandparent?: NodeAddress): void {
    const key = addressKey(parent);
    path.add(key);
    for (const line of replica.readOutline(parent).rows) {
      rows.push({ line, level: path.size, grandparent });
      if (line.hasChildren && !path.has(addressKey(line.node))) {
        visit(line.node, parent);
      }
    }
    path.delete(key);
  }
  visit(replica.system.home);
  return rows;
}

export function Home({ replica, status, closing }: { replica: Workspace; status: SaveStatus; closing: boolean }) {
  const [, revise] = useState(0);
  const [focus, setFocus] = useState<Focus>();
  const home = replica.system.home;

  useEffect(() => replica.subscribeChanges(() => revise((revision) => revision + 1)), [replica]);

  const directFocus = (node: NodeAddress, offset: number) => {
    setFocus((previous) => ({ key: addressKey(node), offset, sequence: (previous?.sequence ?? 0) + 1 }));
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

  function act(action: LineAction, row: VisibleRow, range: LineRange): void {
    const { line, grandparent } = row;
    switch (action) {
      case "enter": {
        const node = replica.execute(enter, line, range, line.hasChildren);
        if (node !== undefined) {
          directFocus(node, 0);
        }
        break;
      }
      case "indent":
        if (replica.execute(indent, line)) {
          directFocus(line.node, range.start);
        }
        break;
      case "outdent":
        if (grandparent !== undefined && replica.execute(outdent, line, grandparent)) {
          directFocus(line.node, range.start);
        }
        break;
      case "undo":
      case "redo":
        history(action);
        break;
    }
  }

  const title = replica
    .readNodeHeader(home)
    .name.map((run) => run.text)
    .join("");
  const rows = visibleRows(replica);
  return (
    <div onKeyDown={keyboardHistory}>
      <Page.Root id="home" width="standard">
        <PageBar.Root titleDisplay="large">
          <PageBar.Title>{title}</PageBar.Title>
        </PageBar.Root>
        <Page.Content>
          <div className="lode-outline-toolbar">
            <Button size="sm" variant="secondary" disabled={closing} onClick={add}>
              <Plus size={14} aria-hidden="true" /> 新建节点
            </Button>
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="撤销"
              disabled={closing || !replica.canUndo()}
              onClick={() => history("undo")}
            >
              <Undo2 size={15} aria-hidden="true" />
            </IconButton>
            <IconButton
              size="sm"
              variant="ghost"
              aria-label="重做"
              disabled={closing || !replica.canRedo()}
              onClick={() => history("redo")}
            >
              <Redo2 size={15} aria-hidden="true" />
            </IconButton>
            <div className="lode-save-status" role="status">
              <Text size="caption" tone="muted">
                {closing ? "正在关闭工作区…" : !status.connected ? "等待重连" : status.saving ? "保存中…" : "已保存"}
              </Text>
            </div>
          </div>
          {!status.connected && (
            <Callout.Root tone="warning" role="status">
              <Callout.Body>
                <Callout.Text>后台保存服务已断开，正在重连。此窗口中的编辑会在重连后补存。</Callout.Text>
              </Callout.Body>
            </Callout.Root>
          )}
          <div className="lode-outline" role="list" aria-label="Home 大纲" aria-busy={closing}>
            {rows.map((row) => {
              const { line, level } = row;
              const key = addressKey(line.node);
              return (
                <div
                  key={`${addressKey(line.parent)}/${key}`}
                  data-depth={level - 1}
                  className="lode-outline-row"
                  role="listitem"
                  style={{ paddingInlineStart: (level - 1) * 24 }}
                >
                  <span className="lode-outline-bullet" aria-hidden="true" />
                  <LineEditor
                    runs={line.name}
                    focus={focus?.key === key ? focus : undefined}
                    writable={!closing}
                    edit={(delta) => {
                      replica.execute(editLineText, line, delta);
                    }}
                    act={(action, range) => act(action, row, range)}
                  />
                </div>
              );
            })}
          </div>
        </Page.Content>
      </Page.Root>
    </div>
  );
}
