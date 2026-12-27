// Purpose: Dispatches Supertag Schema CLI subcommands (list, show, create, extends, field, done-map, tab).

import { LodeAppError, type DoneMappingRuleInput } from "@lode/client";
import { requireArg, type CliOutput } from "./admin-commands.ts";
import { boolFlag, listFlag, parseFieldConfigFlags, stringFlag, type ParsedCliArgs } from "./args.ts";
import { runMutation, type MutationContext } from "./commands.ts";
import { formatTagDetail, formatTagList, formatTagTabs } from "./format.ts";
import { parseQueryClauses, parseViewFlag } from "./query-commands.ts";

function parseDoneMappingFlag(raw: string): DoneMappingRuleInput {
  const eq = raw.indexOf("=");
  if (eq > 0) {
    const field = raw.slice(0, eq).trim();
    const value = raw.slice(eq + 1).trim();
    return { field, action: "setValues", values: [value] };
  }
  const colon = raw.lastIndexOf(":");
  if (
    colon > 0 &&
    raw
      .slice(colon + 1)
      .trim()
      .toLowerCase() === "clear"
  ) {
    return { field: raw.slice(0, colon).trim(), action: "clear" };
  }
  throw new LodeAppError("INVALID_INPUT", `Invalid done-mapping rule "${raw}". Expected field=value or field:clear.`);
}

export async function handleTagCommand(ctx: MutationContext, args: ParsedCliArgs): Promise<CliOutput> {
  const sub = args.commandPath[1] ?? "";
  const sub2 = args.commandPath[2] ?? "";

  switch (sub) {
    case "list": {
      const { data } = await ctx.client.call(ctx.workspaceId, "tag.list", {});
      return ctx.emit(data, formatTagList(data));
    }
    case "show": {
      const tag = requireArg(args.rest[0], "tag show <tag>");
      const { data } = await ctx.client.call(ctx.workspaceId, "tag.show", { tag });
      return ctx.emit(data, formatTagDetail(data.tag));
    }
    case "create": {
      const name = requireArg(args.rest[0], "tag create <name>");
      const parents = listFlag(args, "extends");
      return runMutation(
        ctx,
        "tag.create",
        {
          name,
          ...(parents.length > 0 ? { extends: parents } : {}),
          ...(boolFlag(args, "checkbox") ? { showCheckbox: true } : {}),
        },
        (data) => formatTagDetail(data.tag),
      );
    }
    case "extends":
      return handleTagExtends(ctx, sub2, args);
    case "field":
      return handleTagField(ctx, sub2, args);
    case "done-map":
      return handleTagDoneMap(ctx, sub2, args);
    case "tab":
      return handleTagTab(ctx, sub2, args);
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode tag <list|show|create|extends|field|done-map|tab>", {
        hint: 'Run "lode tag --help" to see subcommands.',
      });
  }
}

async function handleTagExtends(ctx: MutationContext, sub: string, args: ParsedCliArgs): Promise<CliOutput> {
  const tag = requireArg(args.rest[0], `tag extends ${sub || "add|rm"} <tag> <parent>`);
  const parent = requireArg(args.rest[1], `tag extends ${sub || "add|rm"} <tag> <parent>`);
  if (sub === "add") {
    return runMutation(ctx, "tag.extends.add", { tag, parent }, (data) => formatTagDetail(data.tag));
  }
  if (sub === "rm") {
    return runMutation(ctx, "tag.extends.remove", { tag, parent }, (data) => formatTagDetail(data.tag));
  }
  throw new LodeAppError("INVALID_INPUT", "Usage: lode tag extends <add|rm> <tag> <parent>");
}

async function handleTagField(ctx: MutationContext, sub: string, args: ParsedCliArgs): Promise<CliOutput> {
  const tag = requireArg(args.rest[0], `tag field ${sub || "add|rm|to-optional|to-template"} <tag> <field>`);
  const field = requireArg(args.rest[1], `tag field ${sub || "add|rm|to-optional|to-template"} <tag> <field>`);
  switch (sub) {
    case "add": {
      const defaults = listFlag(args, "default");
      const options = listFlag(args, "option");
      const config = parseFieldConfigFlags(args);
      return runMutation(
        ctx,
        "tag.field.add",
        {
          tag,
          field,
          ...(boolFlag(args, "optional") ? { optional: true } : {}),
          ...(defaults.length > 0 ? { defaultValue: defaults.length === 1 ? defaults[0]! : defaults } : {}),
          ...(config !== undefined ? { config } : {}),
          ...(options.length > 0 ? { options } : {}),
          ...(boolFlag(args, "publish") ? { publish: true } : {}),
        },
        (data) =>
          `Added ${data.optional ? "optional " : ""}field ${data.field.name} (${data.field.id}) to #${data.tag.name}\n`,
      );
    }
    case "rm":
      return runMutation(ctx, "tag.field.remove", { tag, field }, (data) =>
        data.removed
          ? `Removed field ${data.fieldId} from #${data.tag.name}\n`
          : `Field ${data.fieldId} was not attached to #${data.tag.name}\n`,
      );
    case "to-optional":
    case "to-template":
      return runMutation(ctx, "tag.field.move", { tag, field, mode: sub }, (data) =>
        data.changed
          ? `Moved field ${data.fieldId} (${sub}) on #${data.tag.name}\n`
          : `Field ${data.fieldId} unchanged on #${data.tag.name}\n`,
      );
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode tag field <add|rm|to-optional|to-template> <tag> <field>");
  }
}

async function handleTagDoneMap(ctx: MutationContext, sub: string, args: ParsedCliArgs): Promise<CliOutput> {
  const tag = requireArg(args.rest[0], `tag done-map ${sub || "set|clear"} <tag>`);
  if (sub === "set") {
    const checked = listFlag(args, "on-done").map(parseDoneMappingFlag);
    const unchecked = listFlag(args, "on-open").map(parseDoneMappingFlag);
    if (checked.length === 0 && unchecked.length === 0) {
      throw new LodeAppError("INVALID_INPUT", "Specify at least one --on-done or --on-open rule", {
        hint: "Example: lode tag done-map set 作品 --on-done 状态=看过 --on-open 状态=在看",
      });
    }
    return runMutation(ctx, "tag.doneMapping.set", { tag, checked, unchecked }, (data) => formatTagDetail(data.tag));
  }
  if (sub === "clear") {
    return runMutation(ctx, "tag.doneMapping.clear", { tag }, (data) => formatTagDetail(data.tag));
  }
  throw new LodeAppError("INVALID_INPUT", "Usage: lode tag done-map <set|clear> <tag>");
}

async function handleTagTab(ctx: MutationContext, sub: string, args: ParsedCliArgs): Promise<CliOutput> {
  const tag = requireArg(args.rest[0], `tag tab ${sub || "list|add|rm|move"} <tag>`);
  switch (sub) {
    case "list": {
      const { data } = await ctx.client.call(ctx.workspaceId, "tag.tab.list", { tag });
      return ctx.emit(data, formatTagTabs(data));
    }
    case "add": {
      const searchName = stringFlag(args, "search");
      const noteName = stringFlag(args, "note");
      const refTarget = stringFlag(args, "ref");
      const modeCount = [searchName, noteName, refTarget].filter((v) => v !== undefined).length;
      if (modeCount !== 1) {
        throw new LodeAppError(
          "INVALID_INPUT",
          "Specify exactly one of --search <name>, --note <name>, or --ref <node>",
        );
      }
      if (refTarget !== undefined) {
        return runMutation(
          ctx,
          "tag.tab.add",
          { tag, kind: "reference", target: refTarget },
          (data) => `Added reference tab ${data.tab.name || data.tab.id} (${data.tab.id}) to #${data.tag.name}\n`,
        );
      }
      if (noteName !== undefined) {
        return runMutation(
          ctx,
          "tag.tab.add",
          { tag, kind: "note", name: noteName },
          (data) => `Added note tab ${data.tab.name || data.tab.id} (${data.tab.id}) to #${data.tag.name}\n`,
        );
      }
      const clauses = parseQueryClauses(args);
      return runMutation(
        ctx,
        "tag.tab.add",
        {
          tag,
          kind: "search",
          name: searchName,
          ...(clauses.length > 0 ? { clauses } : {}),
          viewType: parseViewFlag(args),
        },
        (data) => `Added search tab ${data.tab.name} (${data.tab.id}) to #${data.tag.name}\n`,
      );
    }
    case "rm": {
      const tab = requireArg(args.rest[1], "tag tab rm <tag> <tab>");
      return runMutation(ctx, "tag.tab.remove", { tag, tab }, (data) =>
        data.removed ? `Removed tab ${data.tabId} from #${data.tag.name}\n` : `Tab ${data.tabId} unchanged\n`,
      );
    }
    case "move": {
      const tab = requireArg(args.rest[1], "tag tab move <tag> <tab> <position>");
      const rawPos = requireArg(args.rest[2], "tag tab move <tag> <tab> <position>");
      if (!/^\d+$/u.test(rawPos)) {
        throw new LodeAppError("INVALID_INPUT", `Position must be a non-negative integer, got "${rawPos}"`);
      }
      return runMutation(ctx, "tag.tab.reorder", { tag, tab, position: Number(rawPos) }, (data) =>
        formatTagTabs({ tag: data.tag, tabs: data.tabs }),
      );
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode tag tab <list|add|rm|move> <tag>");
  }
}
