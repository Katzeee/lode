// Purpose: Exposes path-keyed CLI handlers for Supertag Schema subcommands driven by spec usage metadata.

import { LodeAppError, type DoneMappingRuleInput } from "@lode/client";
import { requireArg } from "./admin-commands.ts";
import { boolFlag, listFlag, parseFieldConfigFlags, stringFlag } from "./args.ts";
import { runMutation, type LeafHandler } from "./commands.ts";
import { formatTagDetail, formatTagList, formatTagTabs } from "./format.ts";
import { parseQueryClauses, parseViewFlag } from "./query-commands.ts";

function parseDoneMappingFlag(raw: string): DoneMappingRuleInput {
  const eq = raw.indexOf("=");
  if (eq > 0) {
    return { field: raw.slice(0, eq).trim(), action: "setValues", values: [raw.slice(eq + 1).trim()] };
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

export const TAG_HANDLERS: Readonly<Record<string, LeafHandler>> = {
  "tag.list": async (ctx) => {
    const { data } = await ctx.client.call(ctx.workspaceId, "tag.list", {});
    return ctx.emit(data, formatTagList(data));
  },
  "tag.show": async (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const { data } = await ctx.client.call(ctx.workspaceId, "tag.show", { tag });
    return ctx.emit(data, formatTagDetail(data.tag));
  },
  "tag.create": (ctx, args) => {
    const name = requireArg(args.rest[0], args.commandSpec!.usage);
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
  },
  "tag.extends.add": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const parent = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "tag.extends.add", { tag, parent }, (data) => formatTagDetail(data.tag));
  },
  "tag.extends.rm": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const parent = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "tag.extends.remove", { tag, parent }, (data) => formatTagDetail(data.tag));
  },
  "tag.field.add": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const field = requireArg(args.rest[1], args.commandSpec!.usage);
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
  },
  "tag.field.rm": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const field = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "tag.field.remove", { tag, field }, (data) =>
      data.removed
        ? `Removed field ${data.fieldId} from #${data.tag.name}\n`
        : `Field ${data.fieldId} was not attached to #${data.tag.name}\n`,
    );
  },
  "tag.field.to-optional": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const field = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "tag.field.move", { tag, field, mode: "to-optional" }, (data) =>
      data.changed
        ? `Moved field ${data.fieldId} (to-optional) on #${data.tag.name}\n`
        : `Field ${data.fieldId} unchanged on #${data.tag.name}\n`,
    );
  },
  "tag.field.to-template": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const field = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "tag.field.move", { tag, field, mode: "to-template" }, (data) =>
      data.changed
        ? `Moved field ${data.fieldId} (to-template) on #${data.tag.name}\n`
        : `Field ${data.fieldId} unchanged on #${data.tag.name}\n`,
    );
  },
  "tag.done-map.set": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const checked = listFlag(args, "on-done").map(parseDoneMappingFlag);
    const unchecked = listFlag(args, "on-open").map(parseDoneMappingFlag);
    if (checked.length === 0 && unchecked.length === 0) {
      throw new LodeAppError("INVALID_INPUT", "Specify at least one --on-done or --on-open rule", {
        hint: "Example: lode tag done-map set 作品 --on-done 状态=看过 --on-open 状态=在看",
      });
    }
    return runMutation(ctx, "tag.doneMapping.set", { tag, checked, unchecked }, (data) => formatTagDetail(data.tag));
  },
  "tag.done-map.clear": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    return runMutation(ctx, "tag.doneMapping.clear", { tag }, (data) => formatTagDetail(data.tag));
  },
  "tag.tab.list": async (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const { data } = await ctx.client.call(ctx.workspaceId, "tag.tab.list", { tag });
    return ctx.emit(data, formatTagTabs(data));
  },
  "tag.tab.add": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const searchName = stringFlag(args, "search");
    const noteName = stringFlag(args, "note");
    const refTarget = stringFlag(args, "ref");
    if ([searchName, noteName, refTarget].filter((v) => v !== undefined).length !== 1) {
      throw new LodeAppError("INVALID_INPUT", "Specify exactly one of --search <name>, --note <name>, or --ref <node>");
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
  },
  "tag.tab.rm": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const tab = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "tag.tab.remove", { tag, tab }, (data) =>
      data.removed ? `Removed tab ${data.tabId} from #${data.tag.name}\n` : `Tab ${data.tabId} unchanged\n`,
    );
  },
  "tag.tab.move": (ctx, args) => {
    const tag = requireArg(args.rest[0], args.commandSpec!.usage);
    const tab = requireArg(args.rest[1], args.commandSpec!.usage);
    const rawPos = requireArg(args.rest[2], args.commandSpec!.usage);
    if (!/^\d+$/u.test(rawPos)) {
      throw new LodeAppError("INVALID_INPUT", `Position must be a non-negative integer, got "${rawPos}"`);
    }
    return runMutation(ctx, "tag.tab.reorder", { tag, tab, position: Number(rawPos) }, (data) =>
      formatTagTabs({ tag: data.tag, tabs: data.tabs }),
    );
  },
};
