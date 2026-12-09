// Purpose: Declares reference-aligned Debug commands (Debug node/field/supertag/tuple and Copy node ID) in Command Line without polluting page routing.

import { storedNode } from "@lode/core";
import { toast } from "@cairn/ui";
import { Bug, ClipboardCopy } from "lucide-react";
import { singleOutlineRow, singleTargetNode, type CommandContext, type CommandDefinition } from "./types.ts";

function inspectLabelFor(ctx: CommandContext): string {
  const node = singleTargetNode(ctx);
  if (node === undefined) {
    return ctx.t("debug.inspectNode");
  }
  const header = ctx.replica.readNodeHeader(node);
  if (header.kind === "tuple") {
    return ctx.t("debug.inspectTuple");
  }
  if (header.isFieldDefinition) {
    return ctx.t("debug.inspectField");
  }
  return header.isSupertag ? ctx.t("debug.inspectSupertag") : ctx.t("debug.inspectNode");
}

function tupleDefinitionForDebug(ctx: CommandContext) {
  const row = singleOutlineRow(ctx);
  return row !== undefined && row.line.kind === "tuple" ? row.line.definition : undefined;
}

export const DEBUG_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "debug.inspectNode",
    group: "debug",
    placements: ["command-line"],
    icon: Bug,
    label: inspectLabelFor,
    keywords: () => [
      "debug",
      "debug node",
      "debug field",
      "debug supertag",
      "debug tuple",
      "inspect",
      "facts",
      "调试",
      "检视",
    ],
    when: (ctx) => singleTargetNode(ctx) !== undefined,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        ctx.ui.openDebugInspector(node);
      }
    },
  },
  {
    id: "debug.inspectField",
    group: "debug",
    placements: ["command-line"],
    icon: Bug,
    label: (ctx) => ctx.t("debug.inspectField"),
    keywords: () => ["debug", "debug field", "inspect field", "field definition", "调试字段", "检视字段"],
    when: (ctx) => tupleDefinitionForDebug(ctx) !== undefined,
    run: (ctx) => {
      const def = tupleDefinitionForDebug(ctx);
      if (def !== undefined) {
        ctx.ui.openDebugInspector(def);
      }
    },
  },
  {
    id: "debug.copyNodeId",
    group: "debug",
    placements: ["command-line"],
    icon: ClipboardCopy,
    label: (ctx) => ctx.t("debug.copyNodeId"),
    keywords: () => ["debug", "id", "copy id", "node id", "address", "调试", "复制节点"],
    when: (ctx) => singleTargetNode(ctx) !== undefined,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node === undefined) {
        return;
      }
      const id = storedNode(node);
      void navigator.clipboard?.writeText(id);
      toast({ title: ctx.t("debug.copyNodeIdToast", id) });
    },
  },
];
