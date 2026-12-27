// Purpose: Exposes path-keyed CLI handlers for Field Definition and node field value subcommands.

import { LodeAppError } from "@lode/client";
import { requireArg } from "./admin-commands.ts";
import { boolFlag, listFlag, parseFieldConfigFlags, stringFlag } from "./args.ts";
import { runMutation, type LeafHandler } from "./commands.ts";
import { formatFieldDetail, formatFieldList, formatFieldOptions } from "./format.ts";

export const FIELD_HANDLERS: Readonly<Record<string, LeafHandler>> = {
  "field.list": async (ctx, args) => {
    const published = boolFlag(args, "published");
    const all = boolFlag(args, "all");
    if (published && all) {
      throw new LodeAppError("INVALID_INPUT", "Flags --published and --all cannot be used together");
    }
    const { data } = await ctx.client.call(ctx.workspaceId, "field.list", {
      scope: published ? "published" : all ? "all" : "schema",
      tag: stringFlag(args, "tag"),
    });
    return ctx.emit(data, formatFieldList(data));
  },
  "field.show": async (ctx, args) => {
    const field = requireArg(args.rest[0], args.commandSpec!.usage);
    const { data } = await ctx.client.call(ctx.workspaceId, "field.show", { field, on: stringFlag(args, "on") });
    return ctx.emit(data, formatFieldDetail(data.field));
  },
  "field.create": (ctx, args) => {
    const name = requireArg(args.rest[0], args.commandSpec!.usage);
    const config = parseFieldConfigFlags(args);
    const options = listFlag(args, "option");
    return runMutation(
      ctx,
      "field.create",
      { name, ...(config !== undefined ? { config } : {}), ...(options.length > 0 ? { options } : {}) },
      (data) => formatFieldDetail(data.field),
    );
  },
  "field.config": (ctx, args) => {
    const field = requireArg(args.rest[0], args.commandSpec!.usage);
    const patch = parseFieldConfigFlags(args);
    if (patch === undefined) {
      throw new LodeAppError("INVALID_INPUT", "Specify at least one configuration option to update", {
        hint: 'Run "lode field config --help" to see supported options.',
      });
    }
    return runMutation(ctx, "field.config", { field, on: stringFlag(args, "on"), patch }, (data) =>
      formatFieldDetail(data.field),
    );
  },
  "field.option.list": async (ctx, args) => {
    const field = requireArg(args.rest[0], args.commandSpec!.usage);
    const { data } = await ctx.client.call(ctx.workspaceId, "field.option.list", { field, on: stringFlag(args, "on") });
    return ctx.emit(data, formatFieldOptions(data));
  },
  "field.option.add": (ctx, args) => {
    const field = requireArg(args.rest[0], args.commandSpec!.usage);
    const names = args.rest.slice(1);
    if (names.length === 0) {
      throw new LodeAppError("INVALID_INPUT", `Usage: lode ${args.commandSpec!.usage}`);
    }
    return runMutation(
      ctx,
      "field.option.add",
      { field, on: stringFlag(args, "on"), names },
      (data) => `${data.created.map((opt) => `+ ${opt.name}  (${opt.id})`).join("\n")}\n`,
    );
  },
  "field.option.rm": (ctx, args) => {
    const field = requireArg(args.rest[0], args.commandSpec!.usage);
    const option = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "field.option.remove", { field, on: stringFlag(args, "on"), option }, (data) =>
      data.removed
        ? `Removed option ${data.optionId} from ${data.field.name}\n`
        : `Option ${data.optionId} unchanged\n`,
    );
  },
  "field.source.add": (ctx, args) => {
    const field = requireArg(args.rest[0], args.commandSpec!.usage);
    const source = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "field.source.add", { field, on: stringFlag(args, "on"), source }, (data) =>
      formatFieldDetail(data.field),
    );
  },
  "field.source.rm": (ctx, args) => {
    const field = requireArg(args.rest[0], args.commandSpec!.usage);
    const source = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "field.source.remove", { field, on: stringFlag(args, "on"), source }, (data) =>
      formatFieldDetail(data.field),
    );
  },
  "field.publish": (ctx, args) => {
    const field = requireArg(args.rest[0], args.commandSpec!.usage);
    return runMutation(ctx, "field.publish", { field, on: stringFlag(args, "on") }, (data) =>
      formatFieldDetail(data.field),
    );
  },
  "field.set": (ctx, args) => {
    const target = requireArg(args.rest[0], args.commandSpec!.usage);
    const field = requireArg(args.rest[1], args.commandSpec!.usage);
    const values = args.rest.length >= 3 ? args.rest.slice(2) : [""];
    return runMutation(
      ctx,
      "field.set",
      {
        target,
        field,
        values,
        ...(boolFlag(args, "append") ? { append: true } : {}),
        ...(boolFlag(args, "create") ? { create: true } : {}),
      },
      (data) => `${data.field.fieldName}: ${data.field.values.join(", ") || "(empty)"}\n`,
    );
  },
  "field.clear": (ctx, args) => {
    const target = requireArg(args.rest[0], args.commandSpec!.usage);
    const field = requireArg(args.rest[1], args.commandSpec!.usage);
    return runMutation(ctx, "field.clear", { target, field }, (data) =>
      data.cleared ? `Cleared field ${data.fieldId} on ${data.node.id}\n` : `Field ${data.fieldId} already empty\n`,
    );
  },
};
