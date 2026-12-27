// Purpose: Dispatches Field Definition and node field value CLI subcommands (list, show, create, config, option, source, publish, set, clear).

import { LodeAppError } from "@lode/client";
import { requireArg, type CliOutput } from "./admin-commands.ts";
import { boolFlag, listFlag, parseFieldConfigFlags, stringFlag, type ParsedCliArgs } from "./args.ts";
import { runMutation, type MutationContext } from "./commands.ts";
import { formatFieldDetail, formatFieldList, formatFieldOptions } from "./format.ts";

export async function handleFieldCommand(ctx: MutationContext, args: ParsedCliArgs): Promise<CliOutput> {
  const sub = args.commandPath[1] ?? "";
  const sub2 = args.commandPath[2] ?? "";
  const on = stringFlag(args, "on");

  switch (sub) {
    case "list": {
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
    }
    case "show": {
      const field = requireArg(args.rest[0], "field show <field>");
      const { data } = await ctx.client.call(ctx.workspaceId, "field.show", { field, on });
      return ctx.emit(data, formatFieldDetail(data.field));
    }
    case "create": {
      const name = requireArg(args.rest[0], "field create <name>");
      const config = parseFieldConfigFlags(args);
      const options = listFlag(args, "option");
      return runMutation(
        ctx,
        "field.create",
        {
          name,
          ...(config !== undefined ? { config } : {}),
          ...(options.length > 0 ? { options } : {}),
        },
        (data) => formatFieldDetail(data.field),
      );
    }
    case "config": {
      const field = requireArg(args.rest[0], "field config <field> [options]");
      const patch = parseFieldConfigFlags(args);
      if (patch === undefined) {
        throw new LodeAppError("INVALID_INPUT", "Specify at least one configuration option to update", {
          hint: 'Run "lode field config --help" to see supported options.',
        });
      }
      return runMutation(ctx, "field.config", { field, on, patch }, (data) => formatFieldDetail(data.field));
    }
    case "option":
      return handleFieldOption(ctx, sub2, args, on);
    case "source":
      return handleFieldSource(ctx, sub2, args, on);
    case "publish": {
      const field = requireArg(args.rest[0], "field publish <field>");
      return runMutation(ctx, "field.publish", { field, on }, (data) => formatFieldDetail(data.field));
    }
    case "set": {
      const target = requireArg(args.rest[0], "field set <node> <field> <value>...");
      const field = requireArg(args.rest[1], "field set <node> <field> <value>...");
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
    }
    case "clear": {
      const target = requireArg(args.rest[0], "field clear <node> <field>");
      const field = requireArg(args.rest[1], "field clear <node> <field>");
      return runMutation(ctx, "field.clear", { target, field }, (data) =>
        data.cleared ? `Cleared field ${data.fieldId} on ${data.node.id}\n` : `Field ${data.fieldId} already empty\n`,
      );
    }
    default:
      throw new LodeAppError(
        "INVALID_INPUT",
        "Usage: lode field <list|show|create|config|option|source|publish|set|clear>",
        { hint: 'Run "lode field --help" to see subcommands.' },
      );
  }
}

async function handleFieldOption(
  ctx: MutationContext,
  sub: string,
  args: ParsedCliArgs,
  on: string | undefined,
): Promise<CliOutput> {
  const field = requireArg(args.rest[0], `field option ${sub || "list|add|rm"} <field>`);
  switch (sub) {
    case "list": {
      const { data } = await ctx.client.call(ctx.workspaceId, "field.option.list", { field, on });
      return ctx.emit(data, formatFieldOptions(data));
    }
    case "add": {
      const names = args.rest.slice(1);
      if (names.length === 0) {
        throw new LodeAppError("INVALID_INPUT", "Usage: lode field option add <field> <name>...");
      }
      return runMutation(
        ctx,
        "field.option.add",
        { field, on, names },
        (data) => `${data.created.map((opt) => `+ ${opt.name}  (${opt.id})`).join("\n")}\n`,
      );
    }
    case "rm": {
      const option = requireArg(args.rest[1], "field option rm <field> <option>");
      return runMutation(ctx, "field.option.remove", { field, on, option }, (data) =>
        data.removed
          ? `Removed option ${data.optionId} from ${data.field.name}\n`
          : `Option ${data.optionId} unchanged\n`,
      );
    }
    default:
      throw new LodeAppError("INVALID_INPUT", "Usage: lode field option <list|add|rm> <field>");
  }
}

async function handleFieldSource(
  ctx: MutationContext,
  sub: string,
  args: ParsedCliArgs,
  on: string | undefined,
): Promise<CliOutput> {
  const field = requireArg(args.rest[0], `field source ${sub || "add|rm"} <field> <node>`);
  const source = requireArg(args.rest[1], `field source ${sub || "add|rm"} <field> <node>`);
  if (sub === "add") {
    return runMutation(ctx, "field.source.add", { field, on, source }, (data) => formatFieldDetail(data.field));
  }
  if (sub === "rm") {
    return runMutation(ctx, "field.source.remove", { field, on, source }, (data) => formatFieldDetail(data.field));
  }
  throw new LodeAppError("INVALID_INPUT", "Usage: lode field source <add|rm> <field> <node>");
}
