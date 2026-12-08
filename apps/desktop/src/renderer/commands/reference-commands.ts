// Purpose: Declares block reference copy/paste, promotion, alias editing, and inline mention commands.

import { isProjected, promote, removeAlias, sameAddress, unlink } from "@lode/core";
import { ArrowUpRight, ClipboardPaste, Copy, LocateFixed, PencilLine, Unlink } from "lucide-react";
import { inlineMentionItems } from "../line-document.ts";
import { plainText } from "../workspace-helpers.ts";
import { singleOutlineRow, singleTargetNode, type CommandContext, type CommandDefinition } from "./types.ts";

function canCopyTarget(ctx: CommandContext): boolean {
  const node = singleTargetNode(ctx);
  if (node === undefined || isProjected(node) || sameAddress(node, ctx.replica.system.trash)) {
    return false;
  }
  return ctx.target.kind === "page-header" || ctx.target.kind === "sidebar-node"
    ? !sameAddress(node, ctx.replica.system.schema)
    : true;
}

function labelForCopy(ctx: CommandContext): string {
  if (ctx.target.kind === "page-header") {
    return ctx.target.title;
  }
  if (ctx.target.kind === "sidebar-node") {
    return ctx.target.label;
  }
  const row = singleOutlineRow(ctx);
  if (row !== undefined) {
    return plainText(row.line.name);
  }
  const node = singleTargetNode(ctx);
  return node === undefined ? "" : plainText(ctx.replica.readNodeHeader(node).name);
}

export const REFERENCE_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "reference.copy",
    group: "reference",
    placements: ["row-menu", "header-menu", "sidebar-menu", "table-row-menu", "command-line"],
    icon: Copy,
    label: (ctx) => ctx.t("reference.copy"),
    keywords: () => ["copy reference", "link", "复制引用"],
    when: canCopyTarget,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        ctx.ui.copyReference(node, labelForCopy(ctx));
      }
    },
  },
  {
    id: "reference.paste",
    group: "reference",
    placements: ["row-menu", "header-menu", "command-line"],
    icon: ClipboardPaste,
    label: (ctx) => ctx.t("reference.paste"),
    keywords: () => ["paste reference", "粘贴引用"],
    when: (ctx) => {
      if (ctx.closing) {
        return false;
      }
      if (ctx.target.kind === "outline-rows") {
        return !ctx.target.isTrashRoot && singleOutlineRow(ctx) !== undefined && ctx.target.onPasteAtRow !== undefined;
      }
      return ctx.target.kind === "page-header"
        ? ctx.target.offersChildInput && ctx.target.onPasteInRoot !== undefined
        : false;
    },
    run: (ctx) => {
      if (ctx.target.kind === "outline-rows") {
        const row = singleOutlineRow(ctx);
        if (row !== undefined) {
          ctx.target.onPasteAtRow?.(row);
        }
        return;
      }
      if (ctx.target.kind === "page-header") {
        ctx.target.onPasteInRoot?.();
      }
    },
  },
  {
    id: "reference.promote",
    group: "reference",
    placements: ["row-menu", "command-line"],
    icon: LocateFixed,
    label: (ctx) => ctx.t("reference.promote"),
    keywords: () => ["promote", "bring here", "original", "提升为原件"],
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return row !== undefined && row.line.canPromote;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined) {
        ctx.replica.execute(promote, { parent: row.line.parent, node: row.line.node });
      }
    },
  },
  {
    id: "reference.setAlias",
    group: "reference",
    placements: ["row-menu", "command-line"],
    icon: PencilLine,
    label: (ctx) => (singleOutlineRow(ctx)?.line.hasAlias ? ctx.t("reference.editAlias") : ctx.t("reference.setAlias")),
    keywords: () => ["alias", "rename reference", "别名"],
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return row !== undefined && row.line.canSetAlias;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined) {
        ctx.ui.openAlias({
          parent: row.line.parent,
          node: row.line.node,
          currentAlias: plainText(row.line.name),
          hasAlias: row.line.hasAlias,
        });
      }
    },
  },
  {
    id: "reference.removeAlias",
    group: "reference",
    placements: ["row-menu", "command-line"],
    icon: Unlink,
    label: (ctx) => ctx.t("reference.removeAlias"),
    keywords: () => ["remove alias", "clear alias", "移除别名"],
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return row !== undefined && row.line.hasAlias;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined) {
        ctx.replica.execute(removeAlias, row.line.parent, row.line.node);
      }
    },
  },
  {
    id: "reference.mentions",
    group: "reference",
    placements: ["row-menu", "command-line"],
    icon: ArrowUpRight,
    label: (ctx) => ctx.t("reference.openMention", ""),
    when: (ctx) => {
      const row = singleOutlineRow(ctx);
      return row !== undefined && !row.line.hasAlias && inlineMentionItems(row.line.name).length > 0;
    },
    expandItems: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row === undefined || row.line.hasAlias) {
        return [];
      }
      const mentions = inlineMentionItems(row.line.name);
      const canUnlink = !ctx.closing && row.line.canEditName && row.line.kind !== "tuple";
      return [
        ...mentions.map((mention) => ({
          id: `reference.openMention:${String(mention.offset)}`,
          label: ctx.t("reference.openMention", mention.caption),
          keywords: [mention.caption, "mention", "open", "打开引用"],
          icon: ArrowUpRight,
          run: () => ctx.ui.openNode(mention.ref),
        })),
        ...(canUnlink
          ? mentions.map((mention) => ({
              id: `reference.unlinkMention:${String(mention.offset)}`,
              label: ctx.t("reference.unlinkMention", mention.caption),
              keywords: [mention.caption, "unlink", "mention", "取消链接"],
              icon: Unlink,
              run: () =>
                void ctx.replica.execute(unlink, {
                  host: row.line.node,
                  start: mention.offset,
                  end: mention.offset + 1,
                }),
            }))
          : []),
      ];
    },
  },
];
