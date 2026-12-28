// Purpose: Declares supertag application, removal, conversion, publishing, Schema creation, and Configure panel commands.

import { addressKey, sameAddress, type JournalGranularity, type NodeAddress, type NodeId } from "@lode/core/client";
import { CalendarPlus, CalendarX2, Hash, Plus, SlidersHorizontal, Tag, Upload, X } from "lucide-react";
import type { MessageKey } from "../../i18n/types.ts";
import { todayIsoDate } from "../journal-format.ts";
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
    : ctx.target.nodes.addresses.filter((node) => ctx.meta?.headers[addressKey(node)]?.canTag === true);
}

function removableTags(
  ctx: CommandContext,
): readonly Readonly<{ tag: NodeId; rawName: string; hosts: readonly NodeAddress[] }>[] {
  const rowByKey = new Map(
    (ctx.target.rowContext?.rows ?? []).map((row) => [addressKey(row.line.node), row.line] as const),
  );
  const headerOf = (node: NodeAddress) => rowByKey.get(addressKey(node)) ?? ctx.meta?.headers[addressKey(node)];
  const hosts = targetNodeAddresses(ctx).filter((node) => headerOf(node)?.canRemoveTags === true);
  if (hosts.length === 0) {
    return [];
  }
  const seen = new Map<string, { tag: NodeId; rawName: string }>();
  for (const host of hosts) {
    for (const tag of headerOf(host)?.tags ?? []) {
      if (typeof tag.node !== "string") {
        continue;
      }
      const key = addressKey(tag.node);
      if (!seen.has(key)) {
        seen.set(key, { tag: tag.node, rawName: plainText(tag.name).trim() });
      }
    }
  }
  return [...seen.values()].map((entry) => ({ ...entry, hosts }));
}

const CREATE_JOURNAL_TAG_LABEL: Readonly<Record<JournalGranularity, MessageKey>> = {
  day: "journal.createDefaultDayTag",
  week: "journal.createDefaultWeekTag",
  month: "journal.createDefaultMonthTag",
  year: "journal.createDefaultYearTag",
};

const REMOVE_JOURNAL_TAG_LABEL: Readonly<Record<JournalGranularity, MessageKey>> = {
  day: "journal.removeDefaultDayTag",
  week: "journal.removeDefaultWeekTag",
  month: "journal.removeDefaultMonthTag",
  year: "journal.removeDefaultYearTag",
};

function targetJournalGranularity(ctx: CommandContext): JournalGranularity | undefined {
  return ctx.target.nodes?.editable !== true || singleTargetNode(ctx) === undefined
    ? undefined
    : (singleOutlineRow(ctx)?.rowState.journalDate?.granularity ?? ctx.meta?.targetJournalDate?.granularity);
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
        run: () => void ctx.replica.dispatch({ kind: "removeTag", nodes: entry.hosts, tag: entry.tag }),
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
      return node !== undefined && ctx.meta?.headers[addressKey(node)]?.canConvertToSupertag === true;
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
        void ctx.replica.dispatch({
          kind: "convertToSupertag",
          nodes: rows.map((row) => row.line.node),
          owner,
        });
        return;
      }
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        void ctx.replica.dispatch({ kind: "convertToSupertag", nodes: [node] });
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
      return node !== undefined && ctx.meta?.headers[addressKey(node)]?.canPublish === true;
    },
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        void ctx.replica.dispatch({ kind: "publish", node });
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
  {
    id: "journal.createDefaultTag",
    group: "tags",
    placements: ["row-menu", "header-menu", "command-line"],
    icon: CalendarPlus,
    label: (ctx) => CREATE_JOURNAL_TAG_LABEL[targetJournalGranularity(ctx) ?? "day"],
    when: (ctx) => targetJournalGranularity(ctx) !== undefined && ctx.meta?.hasJournalDefaultTag === false,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        void ctx.replica.dispatch({ kind: "createDefaultJournalTag", node, todayIso: todayIsoDate() });
      }
    },
  },
  {
    id: "journal.removeDefaultTag",
    group: "tags",
    placements: ["row-menu", "header-menu", "command-line"],
    icon: CalendarX2,
    label: (ctx) => REMOVE_JOURNAL_TAG_LABEL[targetJournalGranularity(ctx) ?? "day"],
    when: (ctx) => targetJournalGranularity(ctx) !== undefined && ctx.meta?.hasJournalDefaultTag === true,
    disabled: (ctx) => ctx.closing,
    run: (ctx) => {
      const node = singleTargetNode(ctx);
      if (node !== undefined) {
        void ctx.replica.dispatch({ kind: "removeDefaultJournalTag", node });
      }
    },
  },
];
