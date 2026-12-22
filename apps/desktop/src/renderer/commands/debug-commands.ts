// Purpose: Declares reference-aligned Debug commands (Debug node/field/supertag/tuple and Copy node ID) in Command Line without polluting page routing.

import { storedNode } from "@lode/core";
import { toast } from "@cairn/ui";
import { Bug, ClipboardCopy } from "lucide-react";
import {
  singleOutlineRow,
  singleTargetNode,
  type CommandContext,
  type CommandDefinition,
  type LabelSpec,
} from "./types.ts";

function inspectLabelFor(ctx: CommandContext): LabelSpec {
  const node = singleTargetNode(ctx);
  if (node === undefined) {
    return "debug.inspectNode";
  }
  const header = ctx.replica.readNodeHeader(node);
  if (header.kind === "tuple") {
    return "debug.inspectTuple";
  }
  if (header.isFieldDefinition) {
    return "debug.inspectField";
  }
  return header.isSupertag ? "debug.inspectSupertag" : "debug.inspectNode";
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
    label: () => "debug.inspectField",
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
    label: () => "debug.copyNodeId",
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
