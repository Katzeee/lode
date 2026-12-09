// Purpose: Declares developer-only Debug commands (raw node view, copy node ID, log node snapshot) exposed exclusively in Command Line.

import { addressKey } from "@lode/core";
import { toast } from "@cairn/ui";
import { Bug, ClipboardCopy, Terminal } from "lucide-react";
import { singleTargetNode, type CommandDefinition } from "./types.ts";

export const DEBUG_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "debug.openRawNode",
    group: "debug",
    placements: ["command-line"],
    icon: Bug,
    label: (ctx) => ctx.t("debug.openRawNode"),
    keywords: () => ["debug", "raw", "inspect", "node", "tuple", "field", "调试", "原始节点"],
    when: (ctx) => singleTargetNode(ctx) !== undefined,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        ctx.ui.openRawNode(node);
      }
    },
  },
  {
    id: "debug.copyNodeId",
    group: "debug",
    placements: ["command-line"],
    icon: ClipboardCopy,
    label: (ctx) => ctx.t("debug.copyNodeId"),
    keywords: () => ["debug", "id", "copy id", "address", "node id", "调试", "复制节点"],
    when: (ctx) => singleTargetNode(ctx) !== undefined,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node === undefined) {
        return;
      }
      const id = addressKey(node);
      void navigator.clipboard?.writeText(id);
      toast({ title: ctx.t("debug.copyNodeIdToast", id) });
    },
  },
  {
    id: "debug.logNodeInfo",
    group: "debug",
    placements: ["command-line"],
    icon: Terminal,
    label: (ctx) => ctx.t("debug.logNodeInfo"),
    keywords: () => ["debug", "log", "inspect", "console", "dump", "info", "调试", "控制台"],
    when: (ctx) => singleTargetNode(ctx) !== undefined,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node === undefined) {
        return;
      }
      const header = ctx.replica.readNodeHeader(node);
      const ancestors = ctx.replica.readAncestors(node);
      const fieldConfig = header.isFieldDefinition ? ctx.replica.readFieldConfig(node) : undefined;
      const nodeView = ctx.replica.readNodeView(node);
      const outline = ctx.replica.readOutline(node);
      // eslint-disable-next-line no-console -- Developer debug command prints the inspected node snapshot to DevTools.
      console.info("[lode:debug]", {
        id: addressKey(node),
        node,
        header,
        ancestors,
        fieldConfig,
        nodeView,
        childCount: outline.rows.length,
        children: outline.rows.map((row) => ({ id: addressKey(row.node), kind: row.kind, link: row.link })),
      });
      toast({ title: ctx.t("debug.logNodeInfoToast") });
    },
  },
];
