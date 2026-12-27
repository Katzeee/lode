// Purpose: Declares reference-aligned Debug commands (Debug node/field/supertag/tuple and Copy node ID) in Command Line without polluting page routing.

import { addressKey, storedNode } from "@lode/core/client";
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
  const row = singleOutlineRow(ctx);
  if (row !== undefined) {
    if (row.line.kind === "tuple") {
      return "debug.inspectTuple";
    }
    if (row.line.isFieldDefinition) {
      return "debug.inspectField";
    }
    return row.line.isSupertag ? "debug.inspectSupertag" : "debug.inspectNode";
  }
  const node = singleTargetNode(ctx);
  if (node === undefined) {
    return "debug.inspectNode";
  }
  const header = ctx.meta?.headers[addressKey(node)];
  if (header === undefined) {
    return "debug.inspectNode";
  }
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
