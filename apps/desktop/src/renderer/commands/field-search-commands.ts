// Purpose: Declares field configuration, tuple layout, discoverability, field conversion, and LiveSearch conversion/query-builder commands in the Command Registry.

import {
  becomeTuple,
  convertToPlainNode,
  convertToSearch,
  create,
  makeFieldDiscoverable,
  setTupleVertical,
  type NodeAddress,
} from "@lode/core";
import { Columns2, FileText, Rows2, Search, SlidersHorizontal, Upload } from "lucide-react";
import { canTriggerBecomeTuple } from "../field-helpers.ts";
import { todayIsoDate } from "../journal-format.ts";
import { extendPath, pathKeyOf, stableAddressKey } from "../workspace-helpers.ts";
import { singleOutlineRow, type CommandContext, type CommandDefinition } from "./types.ts";

function fieldDefinitionForContext(ctx: CommandContext): NodeAddress | undefined {
  if (ctx.target.kind === "outline-rows") {
    if (ctx.target.isTrashRoot) {
      return undefined;
    }
    const row = singleOutlineRow(ctx);
    if (row === undefined) {
      return undefined;
    }
    if (row.line.kind === "tuple" && row.line.definition !== undefined) {
      return row.line.definition;
    }
    return row.line.isFieldDefinition ? row.line.node : undefined;
  }
  if (ctx.target.kind === "page-header") {
    return ctx.replica.readNodeHeader(ctx.target.node).isFieldDefinition ? ctx.target.node : undefined;
  }
  return undefined;
}

function searchTargetForContext(ctx: CommandContext): NodeAddress | undefined {
  if (ctx.target.kind === "outline-rows") {
    if (ctx.target.isTrashRoot) {
      return undefined;
    }
    const row = singleOutlineRow(ctx);
    return row !== undefined && row.line.kind === "search" ? row.line.node : undefined;
  }
  if (ctx.target.kind === "page-header") {
    return ctx.replica.readNodeHeader(ctx.target.node).kind === "search" ? ctx.target.node : undefined;
  }
  return undefined;
}

function canConvertRowToSearch(ctx: CommandContext): boolean {
  if (ctx.target.kind !== "outline-rows" || ctx.target.isTrashRoot) {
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
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return ctx.target.kind === "outline-rows" && !ctx.target.isTrashRoot && row?.line.kind === "tuple";
    },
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
      if (ctx.target.kind === "page-header") {
        return ctx.target.offersChildInput && !ctx.target.isSchemaRoot;
      }
      if (ctx.target.kind !== "outline-rows" || ctx.target.isTrashRoot) {
        return false;
      }
      const row = singleOutlineRow(ctx);
      return (
        row !== undefined &&
        (canTriggerBecomeTuple(row, false, ctx.target.isTrashRoot) ||
          (row.line.offersChildInput &&
            row.line.kind !== "tuple" &&
            row.line.kind !== "search" &&
            !row.line.isFieldDefinition))
      );
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.kind === "page-header") {
        const emptyChild = ctx.replica.execute(create, ctx.target.node);
        if (emptyChild !== undefined) {
          ctx.replica.execute(
            becomeTuple,
            { parent: ctx.target.node, node: emptyChild },
            { name: "" },
            "",
            todayIsoDate(),
          );
        }
        return;
      }
      if (ctx.target.kind !== "outline-rows") {
        return;
      }
      const row = singleOutlineRow(ctx);
      if (row === undefined) {
        return;
      }
      if (canTriggerBecomeTuple(row, false, ctx.target.isTrashRoot)) {
        const converted = ctx.replica.execute(
          becomeTuple,
          { parent: row.line.parent, node: row.line.node },
          { name: "" },
          "",
          todayIsoDate(),
        );
        if (converted !== undefined) {
          ctx.target.onRestoreCaret?.(converted, { start: 0, end: 0 }, row.pathKey);
        }
        return;
      }
      const child = ctx.replica.execute(create, row.line.node);
      if (child === undefined) {
        return;
      }
      const converted = ctx.replica.execute(
        becomeTuple,
        { parent: row.line.node, node: child },
        { name: "" },
        "",
        todayIsoDate(),
      );
      if (converted !== undefined) {
        ctx.target.onToggleExpand?.(row.pathKey, true);
        const childPathKey = pathKeyOf(extendPath(row.path, stableAddressKey(ctx.replica, converted)));
        ctx.target.onRestoreCaret?.(converted, { start: 0, end: 0 }, childPathKey);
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
      if (ctx.target.kind !== "outline-rows") {
        return;
      }
      const row = singleOutlineRow(ctx);
      if (row === undefined) {
        return;
      }
      const converted = ctx.replica.execute(
        convertToSearch,
        { parent: row.line.parent, node: row.line.node },
        [],
        ctx.t("liveSearch.untitled"),
      );
      if (converted !== undefined) {
        ctx.target.onToggleExpand?.(row.pathKey, true);
        ctx.target.onOpenQueryEditor?.(row.pathKey);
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
    when: (ctx) => searchTargetForContext(ctx) !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        const row = singleOutlineRow(ctx);
        if (row !== undefined) {
          ctx.target.onToggleExpand?.(row.pathKey, true);
          ctx.target.onToggleQueryEditor?.(row.pathKey);
        }
      } else if (ctx.target.kind === "page-header") {
        ctx.target.onToggleQueryEditor?.();
      }
    },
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
