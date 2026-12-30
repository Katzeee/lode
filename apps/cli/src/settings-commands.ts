// Purpose: Dispatches CLI commands and human formatting for workspace settings (`lode settings ...`).

import { APP_JOURNAL_GRANULARITIES, LodeAppError, type JournalGranularity, type SettingsGetResult } from "@lode/client";
import { requireArg } from "./admin-commands.ts";
import { boolFlag } from "./args.ts";
import { runMutation, type LeafHandler } from "./commands.ts";
import { formatNodeLine } from "./format.ts";

function parseGranularity(raw: string | undefined, usage: string): JournalGranularity {
  const value = requireArg(raw, usage);
  if ((APP_JOURNAL_GRANULARITIES as readonly string[]).includes(value)) {
    return value as JournalGranularity;
  }
  throw new LodeAppError(
    "INVALID_INPUT",
    `Invalid granularity "${value}". Expected one of: ${APP_JOURNAL_GRANULARITIES.join(", ")}.`,
  );
}

export function formatSettingsResult(data: SettingsGetResult): string {
  const lines: string[] = [];
  const tzLabel = data.timezone.mode === "auto" ? `auto (${data.effectiveTimezone})` : data.timezone.timezone;
  lines.push(`Timezone: ${tzLabel}`);
  lines.push("Journaling defaults:");
  for (const granularity of APP_JOURNAL_GRANULARITIES) {
    const tags = data.journalDefaults[granularity];
    const text = tags.length === 0 ? "(none)" : tags.map((tag) => `#${tag.name} (${tag.id})`).join(", ");
    lines.push(`  ${granularity}: ${text}`);
  }
  lines.push("Move targets:");
  if (data.moveTargets.length === 0) {
    lines.push("  (none)");
  } else {
    for (const target of data.moveTargets) {
      lines.push(`  - ${formatNodeLine(target)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export const SETTINGS_HANDLERS: Readonly<Record<string, LeafHandler>> = {
  "settings.show": async (ctx) => {
    const { data } = await ctx.client.call(ctx.workspaceId, "settings.get", {});
    return ctx.emit(data, formatSettingsResult(data));
  },
  "settings.timezone": (ctx, args) => {
    const raw = requireArg(args.rest[0], args.commandSpec!.usage).trim();
    const params =
      raw.toLowerCase() === "auto" ? ({ mode: "auto" } as const) : ({ mode: "manual", timezone: raw } as const);
    return runMutation(ctx, "settings.timezone.set", params, (data) =>
      data.timezone.mode === "auto"
        ? `Workspace timezone: auto (${data.effectiveTimezone})\n`
        : `Workspace timezone: ${data.timezone.timezone}\n`,
    );
  },
  "settings.journal.add": (ctx, args) => {
    const granularity = parseGranularity(args.rest[0], args.commandSpec!.usage);
    const tag = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(
      ctx,
      "settings.journal.add",
      { granularity, tag, createTag: boolFlag(args, "create-tag") || undefined },
      (data) =>
        `${data.granularity}: ${data.tags.map((entry) => `#${entry.name} (${entry.id})`).join(", ") || "(none)"}\n`,
    );
  },
  "settings.journal.rm": (ctx, args) => {
    const granularity = parseGranularity(args.rest[0], args.commandSpec!.usage);
    const tag = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(
      ctx,
      "settings.journal.remove",
      { granularity, tag },
      (data) =>
        `${data.granularity}: ${data.tags.map((entry) => `#${entry.name} (${entry.id})`).join(", ") || "(none)"}\n`,
    );
  },
  "settings.move-target.add": (ctx, args) => {
    const target = requireArg(args.rest[0], args.commandSpec!.usage);
    return runMutation(ctx, "settings.moveTargets.add", { target }, (data) =>
      data.moveTargets.length === 0
        ? "Move targets: (none)\n"
        : `Move targets (${data.moveTargets.length}):\n${data.moveTargets.map((n) => `  - ${formatNodeLine(n)}`).join("\n")}\n`,
    );
  },
  "settings.move-target.rm": (ctx, args) => {
    const target = requireArg(args.rest[0], args.commandSpec!.usage);
    return runMutation(ctx, "settings.moveTargets.remove", { target }, (data) =>
      data.moveTargets.length === 0
        ? "Move targets: (none)\n"
        : `Move targets (${data.moveTargets.length}):\n${data.moveTargets.map((n) => `  - ${formatNodeLine(n)}`).join("\n")}\n`,
    );
  },
};
