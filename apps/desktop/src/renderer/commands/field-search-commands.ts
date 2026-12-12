// Purpose: Declares field configuration, tuple layout, discoverability, field conversion, and LiveSearch conversion/query-builder commands.

import {
  becomeTuple,
  convertToPlainNode,
  convertToSearch,
  makeFieldDiscoverable,
  setTupleVertical,
  type NodeAddress,
} from "@lode/core";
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
  return node !== undefined && ctx.replica.readNodeHeader(node).isFieldDefinition ? node : undefined;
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
  return node !== undefined && ctx.replica.readNodeHeader(node).kind === "search" ? node : undefined;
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
    label: (ctx) => ctx.t("field.configure"),
    keywords: () => ["configure field", "field settings", "field type", "配置字段", "字段设置"],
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
    iconFor: (ctx) => {
      const row = singleOutlineRow(ctx);
      return row !== undefined && ctx.replica.isTupleVertical(row.line.node) ? Columns2 : Rows2;
    },
    label: (ctx) => {
      const row = singleOutlineRow(ctx);
      return row !== undefined && ctx.replica.isTupleVertical(row.line.node)
        ? ctx.t("field.displayHorizontally")
        : ctx.t("field.displayVertically");
    },
    keywords: () => ["vertical", "horizontal", "tuple layout", "field layout", "纵向", "横向"],
    when: (ctx) => ctx.target.nodes?.editable === true && singleOutlineRow(ctx)?.line.kind === "tuple",
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined && row.line.kind === "tuple") {
        ctx.replica.execute(setTupleVertical, row.line.node, !ctx.replica.isTupleVertical(row.line.node));
      }
    },
  },
  {
    id: "field.makeDiscoverable",
    group: "fields",
    placements: ["header-menu", "command-line"],
    icon: Upload,
    label: (ctx) => ctx.t("field.makeDiscoverable"),
    keywords: () => ["make discoverable", "publish field", "schema", "设为全局可发现", "发布字段"],
    when: (ctx) => {
      const def = fieldDefinitionForContext(ctx);
      return def !== undefined && ctx.replica.readNodeHeader(def).canMakeDiscoverable;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const def = fieldDefinitionForContext(ctx);
      if (def !== undefined) {
        ctx.replica.execute(makeFieldDiscoverable, def);
      }
    },
  },
  {
    id: "field.convertToField",
    group: "fields",
    placements: ["command-line"],
    icon: SlidersHorizontal,
    label: (ctx) => ctx.t("field.convertToField"),
    keywords: () => ["create field", "new field", "convert to field", "tuple", "创建字段", "新建字段", "转为字段"],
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
      const converted = ctx.replica.execute(
        becomeTuple,
        { parent: row.line.parent, node: row.line.node },
        { name: "" },
        "",
        todayIsoDate(),
      );
      if (converted !== undefined) {
        rc.restoreCaret(converted, { start: 0, end: 0 }, row.pathKey);
      }
    },
  },
  {
    id: "search.convertToSearch",
    group: "view",
    placements: ["command-line"],
    icon: Search,
    label: (ctx) => ctx.t("liveSearch.convertToSearch"),
    keywords: () => ["convert to search", "live search", "query", "转为搜索节点", "动态搜索"],
    when: canConvertRowToSearch,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const rc = ctx.target.rowContext;
      const row = rc?.singleRow;
      if (rc === undefined || row === undefined) {
        return;
      }
      const converted = ctx.replica.execute(
        convertToSearch,
        { parent: row.line.parent, node: row.line.node },
        [],
        ctx.t("liveSearch.untitled"),
      );
      if (converted !== undefined) {
        ctx.target.expandable?.setExpanded(true);
        rc.openQueryEditor?.(row.pathKey);
      }
    },
  },
  {
    id: "search.toggleQueryEditor",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: SlidersHorizontal,
    label: (ctx) => ctx.t("liveSearch.editQuery"),
    keywords: () => ["edit query", "query builder", "search expression", "编辑查询", "查询构建器"],
    when: (ctx) => ctx.target.queryEditor !== undefined && searchTargetForContext(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.target.queryEditor?.toggle(),
  },
  {
    id: "search.convertToPlain",
    group: "view",
    placements: ["header-menu", "command-line"],
    icon: FileText,
    label: (ctx) => ctx.t("liveSearch.convertToPlain"),
    keywords: () => ["convert to plain", "remove search", "转为普通节点"],
    when: (ctx) => searchTargetForContext(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const target = searchTargetForContext(ctx);
      if (target !== undefined) {
        ctx.replica.execute(convertToPlainNode, target);
      }
    },
  },
];
