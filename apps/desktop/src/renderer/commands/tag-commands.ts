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
  if (ctx.target.nodes?.editable !== true) {
    return [];
  }
  return ctx.target.rowContext !== undefined
    ? ctx.target.rowContext.rows.filter((row) => row.line.canTag).map((row) => row.line.node)
    : ctx.target.nodes.addresses.filter((node) => ctx.replica.readNodeHeader(node).canTag);
}

function removableTags(
  ctx: CommandContext,
): readonly Readonly<{ tag: NodeAddress; rawName: string; hosts: readonly NodeAddress[] }>[] {
  const hosts = targetNodeAddresses(ctx).filter((node) => ctx.replica.readNodeHeader(node).canRemoveTags);
  if (hosts.length === 0) {
    return [];
  }
  const seen = new Map<string, { tag: NodeAddress; rawName: string }>();
  for (const host of hosts) {
    for (const tag of ctx.replica.readNodeHeader(host).tags) {
      const key = addressKey(tag.node);
      if (!seen.has(key)) {
        seen.set(key, { tag: tag.node, rawName: plainText(tag.name).trim() });
      }
    }
  }
  return [...seen.values()].map((entry) => ({ ...entry, hosts }));
}

export const TAG_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "tag.add",
    group: "tags",
    placements: ["header-menu", "command-line"],
    shortcutId: "tag.add",
    icon: Tag,
    label: () => "tag.add",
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
    placements: ["header-menu", "command-line"],
    icon: X,
    label: () => "tag.removeTagMenu",
    when: (ctx) => removableTags(ctx).length > 0,
    disabled: (ctx) => ctx.closing,
    subcommands: (ctx) =>
      removableTags(ctx).map((entry) => ({
        id: `tag.remove:${addressKey(entry.tag)}`,
        frecencyKey: "tag.remove",
        label: { key: "tag.removeNamed", render: (t) => t("tag.removeNamed", entry.rawName || t("nav.untitled")) },
        icon: Hash,
        disabled: ctx.closing,
        run: () => void ctx.replica.execute(removeTag, entry.hosts, entry.tag),
      })),
  },
  {
    id: "tag.convertToSupertag",
    group: "tags",
    placements: ["header-menu", "command-line"],
    icon: Hash,
    label: () => "tag.convertToSupertag",
    when: (ctx) => {
      if (ctx.target.nodes?.editable !== true) {
        return false;
      }
      if (ctx.target.rowContext !== undefined) {
        const rows = targetOutlineRows(ctx);
        return rows.length > 0 && rows.every((row) => row.line.canConvertToSupertag);
      }
      const node = singleTargetNode(ctx);
      return node !== undefined && ctx.replica.readNodeHeader(node).canConvertToSupertag;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      if (ctx.target.rowContext !== undefined) {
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
    placements: ["header-menu", "command-line"],
    icon: Upload,
    label: () => "tag.publishToSchema",
    when: (ctx) => {
      if (ctx.target.nodes?.editable !== true) {
        return false;
      }
      if (ctx.target.rowContext !== undefined) {
        const row = singleOutlineRow(ctx);
        return row !== undefined && row.line.canPublish;
      }
      const node = singleTargetNode(ctx);
      return node !== undefined && ctx.replica.readNodeHeader(node).canPublish;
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
    label: () => "schema.newSupertag",
    when: () => true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.ui.openCreateSupertag(),
  },
  {
    id: "tag.toggleConfigure",
    group: "tags",
    placements: ["header-menu", "command-line"],
    icon: SlidersHorizontal,
    label: (ctx) => (ctx.view?.configureOpen ? "homepage.closeConfigure" : "homepage.configure"),
    when: (ctx) => ctx.view?.onToggleConfigure !== undefined,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => ctx.view?.onToggleConfigure?.(),
  },
];
