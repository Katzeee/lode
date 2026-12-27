// Purpose: Declares field configuration, tuple layout, discoverability, field conversion, and LiveSearch conversion/query-builder commands.

import { addressKey, type NodeAddress } from "@lode/core/client";
import { Columns2, FileText, Rows2, Search, SlidersHorizontal, Upload } from "lucide-react";
import { canTriggerBecomeTuple } from "../field-helpers.ts";
import { todayIsoDate } from "../journal-format.ts";
import { singleOutlineRow, singleTargetNode, type CommandContext, type CommandDefinition } from "./types.ts";

function fieldDefinitionForContext(ctx: CommandContext): NodeAddress | undefined {
  if (ctx.target.nodes?.editable !== true) {
    return undefined;
  }
  const row = singleOutlineRow(ctx);
  if (row !== undefined) {
    if (row.line.kind === "tuple" && row.line.definition !== undefined) {
      return row.line.definition;
    }
    return row.line.isFieldDefinition ? row.line.node : undefined;
  }
  if (ctx.target.rowContext !== undefined) {
    return undefined;
  }
  const node = singleTargetNode(ctx);
  return node !== undefined && ctx.meta?.headers[addressKey(node)]?.isFieldDefinition ? node : undefined;
}

function searchTargetForContext(ctx: CommandContext): NodeAddress | undefined {
  if (ctx.target.nodes?.editable !== true) {
    return undefined;
  }
  const row = singleOutlineRow(ctx);
  if (row !== undefined) {
    return row.line.kind === "search" ? row.line.node : undefined;
  }
  if (ctx.target.rowContext !== undefined) {
    return undefined;
  }
  const node = singleTargetNode(ctx);
  return node !== undefined && ctx.meta?.headers[addressKey(node)]?.kind === "search" ? node : undefined;
}

function isRowTupleVertical(ctx: CommandContext): boolean {
  if (ctx.meta?.isTupleVertical !== undefined) {
    return ctx.meta.isTupleVertical;
  }
  const row = singleOutlineRow(ctx);
  return row !== undefined && row.line.kind === "tuple" && !row.isHorizontalTuple;
}

function canConvertRowToSearch(ctx: CommandContext): boolean {
  if (ctx.target.nodes?.editable !== true) {
    return false;
  }
  const row = singleOutlineRow(ctx);
  if (row === undefined) {
    return false;
  }
  const { line } = row;
  return (
    line.kind === undefined &&
    !line.isSupertag &&
    !line.isFieldDefinition &&
    line.link !== "reference" &&
    line.canEditName &&
    !line.hasChildren
  );
}

export const FIELD_AND_SEARCH_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "field.configure",
    group: "fields",
    placements: ["header-menu", "command-line"],
    icon: SlidersHorizontal,
    label: () => "field.configure",
    when: (ctx) => fieldDefinitionForContext(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const def = fieldDefinitionForContext(ctx);
      if (def !== undefined) {
        ctx.ui.openConfigure(def);
      }
    },
  },
  {
    id: "field.toggleVertical",
    group: "fields",
    placements: ["command-line"],
    iconFor: (ctx) => (isRowTupleVertical(ctx) ? Columns2 : Rows2),
    label: (ctx) => (isRowTupleVertical(ctx) ? "field.displayHorizontally" : "field.displayVertically"),
    when: (ctx) => ctx.target.nodes?.editable === true && singleOutlineRow(ctx)?.line.kind === "tuple",
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined && row.line.kind === "tuple") {
        void ctx.replica.dispatch({
          kind: "setTupleVertical",
          tupleAddress: row.line.node,
          vertical: !isRowTupleVertical(ctx),
        });
      }
    },
  },
  {
    id: "field.makeDiscoverable",
    group: "fields",
    placements: ["header-menu", "command-line"],
    icon: Upload,
    label: () => "field.makeDiscoverable",
    when: (ctx) => {
      const def = fieldDefinitionForContext(ctx);
      return def !== undefined && ctx.meta?.headers[addressKey(def)]?.canMakeDiscoverable === true;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const def = fieldDefinitionForContext(ctx);
      if (def !== undefined) {
        void ctx.replica.dispatch({ kind: "makeFieldDiscoverable", fieldAddress: def });
      }
    },
  },
  {
    id: "field.convertToField",
    group: "fields",
    placements: ["command-line"],
    icon: SlidersHorizontal,
    label: () => "field.convertToField",
    when: (ctx) => {
      const rc = ctx.target.rowContext;
      return (
        rc !== undefined &&
        rc.singleRow !== undefined &&
        !rc.isTrashRoot &&
        canTriggerBecomeTuple(rc.singleRow, rc.inTableCell === true, rc.isTrashRoot)
      );
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const rc = ctx.target.rowContext;
      const row = rc?.singleRow;
      if (rc === undefined || row === undefined) {
        return;
      }
      void ctx.replica
        .dispatch({
          kind: "becomeTuple",
          line: { parent: row.line.parent, node: row.line.node },
          field: { name: "" },
          initialValue: "",
          todayIso: todayIsoDate(),
        })
        .then((converted) => {
          if (converted !== undefined) {
            rc.restoreCaret(converted.tuple, { start: 0, end: 0 }, row.pathKey);
          }
        });
    },
  },
  {
    id: "search.convertToSearch",
    group: "view",
    placements: ["command-line"],
    icon: Search,
    label: () => "liveSearch.convertToSearch",
    when: canConvertRowToSearch,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const rc = ctx.target.rowContext;
      const row = rc?.singleRow;
      if (rc === undefined || row === undefined) {
        return;
      }
      void ctx.replica
        .dispatch({
          kind: "convertToSearch",
          line: { parent: row.line.parent, node: row.line.node },
          clauses: [],
          untitledName: ctx.t("liveSearch.untitled"),
        })
        .then((converted) => {
          if (converted !== undefined) {
            ctx.target.expandable?.setExpanded(true);
            rc.openQueryEditor?.(row.pathKey);
          }
        });
    },
  },
  {
    id: "search.toggleQueryEditor",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: SlidersHorizontal,
    label: () => "liveSearch.editQuery",
    when: (ctx) => ctx.target.queryEditor !== undefined && searchTargetForContext(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.queryEditor?.toggle(),
  },
  {
    id: "search.convertToPlain",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: FileText,
    label: () => "liveSearch.convertToPlain",
    when: (ctx) => searchTargetForContext(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const target = searchTargetForContext(ctx);
      if (target !== undefined) {
        void ctx.replica.dispatch({ kind: "convertToPlainNode", node: target });
      }
    },
  },
];
