// Purpose: Declares supertag application, removal, conversion, publishing, Schema creation, and Configure panel commands.

import { addressKey, convertToSupertag, publish, removeTag, sameAddress, type NodeAddress } from "@lode/core";
import { Hash, Plus, SlidersHorizontal, Tag, Upload, X } from "lucide-react";
import { plainText } from "../workspace-helpers.ts";
import {
  singleOutlineRow,
  singleTargetNode,
  targetNodeAddresses,
  targetOutlineRows,
  type CommandContext,
  type CommandDefinition,
} from "./types.ts";

function taggableTargets(ctx: CommandContext): readonly NodeAddress[] {
  if (ctx.target.kind === "outline-rows") {
    return targetOutlineRows(ctx)
      .filter((row) => row.line.canTag)
      .map((row) => row.line.node);
  }
  if (ctx.target.kind === "page-header") {
    return ctx.replica.readNodeHeader(ctx.target.node).canTag ? [ctx.target.node] : [];
  }
  if (ctx.target.kind === "table-row") {
    return ctx.replica.readNodeHeader(ctx.target.node).canTag ? [ctx.target.node] : [];
  }
  return [];
}

function removableTags(
  ctx: CommandContext,
): readonly Readonly<{ tag: NodeAddress; name: string; hosts: readonly NodeAddress[] }>[] {
  const hosts = targetNodeAddresses(ctx).filter((node) => ctx.replica.readNodeHeader(node).canRemoveTags);
  if (hosts.length === 0) {
    return [];
  }
  const seen = new Map<string, { tag: NodeAddress; name: string }>();
  for (const host of hosts) {
    for (const tag of ctx.replica.readNodeHeader(host).tags) {
      const key = addressKey(tag.node);
      if (!seen.has(key)) {
        seen.set(key, { tag: tag.node, name: plainText(tag.name).trim() || ctx.t("nav.untitled") });
      }
    }
  }
  return [...seen.values()].map((entry) => ({ ...entry, hosts }));
}

export const TAG_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "tag.add",
    group: "tags",
    placements: ["row-menu", "header-menu", "table-row-menu", "command-line"],
    shortcutId: "tag.add",
    icon: Tag,
    label: (ctx) => ctx.t("tag.add"),
    keywords: () => ["add tag", "supertag", "tag", "添加标签", "标签"],
    when: (ctx) => taggableTargets(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const hosts = taggableTargets(ctx);
      if (hosts.length > 0) {
        ctx.ui.openAddTag(hosts);
      }
    },
  },
  {
    id: "tag.remove",
    group: "tags",
    placements: ["row-menu", "header-menu", "table-row-menu", "command-line"],
    icon: X,
    label: (ctx) => ctx.t("tag.removeTagMenu"),
    keywords: () => ["remove tag", "untag", "移除标签"],
    when: (ctx) => removableTags(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    subcommands: (ctx) =>
      removableTags(ctx).map((entry) => ({
        id: `tag.remove:${addressKey(entry.tag)}`,
        label: ctx.t("tag.removeNamed", entry.name),
        keywords: [entry.name, "remove tag", "untag", "移除标签"],
        icon: Hash,
        disabled: ctx.closing,
        run: () => void ctx.replica.execute(removeTag, entry.hosts, entry.tag),
      })),
  },
  {
    id: "tag.convertToSupertag",
    group: "tags",
    placements: ["row-menu", "header-menu", "command-line"],
    icon: Hash,
    label: (ctx) => ctx.t("tag.convertToSupertag"),
    keywords: () => ["convert to supertag", "make supertag", "转为 supertag", "转换为标签"],
    when: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        const rows = targetOutlineRows(ctx);
        return rows.length > 0 && rows.every((row) => row.line.canConvertToSupertag);
      }
      return ctx.target.kind === "page-header"
        ? ctx.replica.readNodeHeader(ctx.target.node).canConvertToSupertag
        : false;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        const rows = targetOutlineRows(ctx);
        const first = rows[0];
        if (first === undefined) {
          return;
        }
        const owner = sameAddress(first.line.parent, ctx.replica.system.schema) ? undefined : first.line.parent;
        ctx.replica.execute(
          convertToSupertag,
          rows.map((row) => row.line.node),
          owner,
        );
        return;
      }
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        ctx.replica.execute(convertToSupertag, [node]);
      }
    },
  },
  {
    id: "tag.publishToSchema",
    group: "tags",
    placements: ["row-menu", "header-menu", "command-line"],
    icon: Upload,
    label: (ctx) => ctx.t("tag.publishToSchema"),
    keywords: () => ["publish", "schema", "发布到 Schema"],
    when: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        const row = singleOutlineRow(ctx);
        return row !== undefined && row.line.canPublish;
      }
      return ctx.target.kind === "page-header" ? ctx.replica.readNodeHeader(ctx.target.node).canPublish : false;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        ctx.replica.execute(publish, node);
      }
    },
  },
  {
    id: "tag.createSupertag",
    group: "tags",
    placements: ["command-line"],
    icon: Plus,
    label: (ctx) => ctx.t("schema.newSupertag"),
    keywords: () => ["new supertag", "create supertag", "新建 supertag"],
    when: () => true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.ui.openCreateSupertag(),
  },
  {
    id: "tag.toggleConfigure",
    group: "tags",
    placements: ["header-menu", "command-line"],
    icon: SlidersHorizontal,
    label: (ctx) => (ctx.view?.configureOpen ? ctx.t("homepage.closeConfigure") : ctx.t("homepage.configure")),
    keywords: () => ["configure supertag", "template", "inspector", "配置 supertag", "模板"],
    when: (ctx) => ctx.view?.onToggleConfigure !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.view?.onToggleConfigure?.(),
  },
];
