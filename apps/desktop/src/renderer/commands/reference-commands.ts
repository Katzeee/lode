// Purpose: Declares block reference copy/paste, promotion, alias editing, and inline mention commands.

import { addressKey, isProjected, sameAddress } from "@lode/core/client";
import { ArrowUpRight, ClipboardPaste, Copy, LocateFixed, PencilLine, Unlink } from "lucide-react";
import type { Translator } from "../../i18n/types.ts";
import { inlineMentionItems } from "../line-document.ts";
import { plainText } from "../workspace-helpers.ts";
import { singleOutlineRow, singleTargetNode, type CommandContext, type CommandDefinition } from "./types.ts";

function canCopyTarget(ctx: CommandContext): boolean {
  const node = singleTargetNode(ctx);
  if (node === undefined || isProjected(node) || sameAddress(node, ctx.replica.system.trash)) {
    return false;
  }
  return ctx.target.rowContext === undefined ? !sameAddress(node, ctx.replica.system.schema) : true;
}

function labelForCopy(ctx: CommandContext): string {
  if (ctx.target.nodes?.label !== undefined) {
    return ctx.target.nodes.label;
  }
  const row = singleOutlineRow(ctx);
  if (row !== undefined) {
    return plainText(row.line.name);
  }
  const node = singleTargetNode(ctx);
  if (node === undefined) {
    return "";
  }
  const header = ctx.meta?.headers[addressKey(node)];
  return header === undefined ? "" : plainText(header.name);
}

export const REFERENCE_COMMANDS: readonly CommandDefinition[] = [
  {
    id: "reference.copy",
    group: "reference",
    placements: ["row-menu", "header-menu", "sidebar-menu", "command-line"],
    icon: Copy,
    label: () => "reference.copy",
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
    label: () => "reference.paste",
    when: (ctx) => !ctx.closing && ctx.target.pasteable !== undefined,
    run: (ctx) => ctx.target.pasteable?.paste(),
  },
  {
    id: "reference.promote",
    group: "reference",
    placements: ["command-line"],
    icon: LocateFixed,
    label: () => "reference.promote",
    when: (ctx) => singleOutlineRow(ctx)?.line.canPromote === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined) {
        void ctx.replica.dispatch({ kind: "promote", line: { parent: row.line.parent, node: row.line.node } });
      }
    },
  },
  {
    id: "reference.setAlias",
    group: "reference",
    placements: ["command-line"],
    icon: PencilLine,
    label: (ctx) => (singleOutlineRow(ctx)?.line.hasAlias ? "reference.editAlias" : "reference.setAlias"),
    when: (ctx) => singleOutlineRow(ctx)?.line.canSetAlias === true,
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
    placements: ["command-line"],
    icon: Unlink,
    label: () => "reference.removeAlias",
    when: (ctx) => singleOutlineRow(ctx)?.line.hasAlias === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const row = singleOutlineRow(ctx);
      if (row !== undefined) {
        void ctx.replica.dispatch({ kind: "removeAlias", host: row.line.parent, subject: row.line.node });
      }
    },
  },
  {
    id: "reference.mentions",
    group: "reference",
    placements: ["command-line"],
    icon: ArrowUpRight,
    label: () => ({ key: "reference.openMention", render: (t) => t("reference.openMention", "") }),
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
          frecencyKey: "reference.openMention",
          label: {
            key: "reference.openMention" as const,
            render: (t: Translator) => t("reference.openMention", mention.caption),
          },
          icon: ArrowUpRight,
          run: () => ctx.ui.openNode(mention.ref),
        })),
        ...(canUnlink
          ? mentions.map((mention) => ({
              id: `reference.unlinkMention:${String(mention.offset)}`,
              frecencyKey: "reference.unlinkMention",
              label: {
                key: "reference.unlinkMention" as const,
                render: (t: Translator) => t("reference.unlinkMention", mention.caption),
              },
              icon: Unlink,
              run: () =>
                void ctx.replica.dispatch({
                  kind: "unlink",
                  range: {
                    host: row.line.node,
                    start: mention.offset,
                    end: mention.offset + 1,
                  },
                }),
            }))
          : []),
      ];
    },
  },
];
