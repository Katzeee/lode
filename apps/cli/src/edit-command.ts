// Purpose: Parses checkbox and done-state flags and dispatches atomic `edit` and `done` CLI commands.

import { LodeAppError } from "@lode/client";
import { requireArg, type CliOutput } from "./admin-commands.ts";
import { boolFlag, listFlag, parseFieldAssignments, stringFlag, type ParsedCliArgs } from "./args.ts";
import { runMutation, type MutationContext } from "./commands.ts";
import { formatNodeLine } from "./format.ts";

export function parseCheckboxFlag(args: ParsedCliArgs): boolean | null | undefined {
  const raw = stringFlag(args, "checkbox");
  if (raw === undefined) {
    return undefined;
  }
  switch (raw.trim().toLowerCase()) {
    case "on":
    case "true":
      return true;
    case "off":
    case "false":
      return false;
    case "inherit":
    case "none":
      return null;
    default:
      throw new LodeAppError("INVALID_INPUT", `Invalid --checkbox "${raw}". Expected on, off, or inherit.`);
  }
}

export function parseDoneFlags(args: ParsedCliArgs, allowDoneFlag: boolean): "done" | "open" | "toggle" | undefined {
  const wantDone = allowDoneFlag && boolFlag(args, "done");
  const wantOpen = boolFlag(args, "open");
  const wantToggle = boolFlag(args, "toggle");
  const count = [wantDone, wantOpen, wantToggle].filter(Boolean).length;
  if (count > 1) {
    throw new LodeAppError("INVALID_INPUT", "Flags --done, --open, and --toggle are mutually exclusive");
  }
  return wantDone ? "done" : wantOpen ? "open" : wantToggle ? "toggle" : undefined;
}

export async function handleEditCommand(ctx: MutationContext, args: ParsedCliArgs): Promise<CliOutput> {
  const { rest } = args;
  const target = requireArg(rest[0], "edit <node> [text] [options]");
  const flagText = stringFlag(args, "text");
  const positionalText = rest.length > 1 ? rest.slice(1).join(" ") : undefined;
  if (flagText !== undefined && positionalText !== undefined) {
    throw new LodeAppError("INVALID_INPUT", "Specify either positional [text] or --text, not both");
  }
  const text = flagText ?? positionalText;
  const addTags = listFlag(args, "add-tag");
  const removeTags = listFlag(args, "rm-tag");
  const fieldList = listFlag(args, "field");
  const appendList = listFlag(args, "add-field");
  const clearFields = listFlag(args, "clear-field");
  const showCheckbox = parseCheckboxFlag(args);
  const done = parseDoneFlags(args, true);
  if (
    text === undefined &&
    addTags.length === 0 &&
    removeTags.length === 0 &&
    fieldList.length === 0 &&
    appendList.length === 0 &&
    clearFields.length === 0 &&
    showCheckbox === undefined &&
    done === undefined
  ) {
    throw new LodeAppError("INVALID_INPUT", "Specify at least one change for edit", {
      hint: 'Run "lode edit --help" to see supported options.',
    });
  }
  return runMutation(
    ctx,
    "edit",
    {
      target,
      ...(text !== undefined ? { text } : {}),
      ...(addTags.length > 0 ? { addTags } : {}),
      ...(removeTags.length > 0 ? { removeTags } : {}),
      ...(fieldList.length > 0 ? { fields: parseFieldAssignments(fieldList) } : {}),
      ...(appendList.length > 0 ? { appendFields: parseFieldAssignments(appendList) } : {}),
      ...(clearFields.length > 0 ? { clearFields } : {}),
      ...(showCheckbox !== undefined ? { showCheckbox } : {}),
      ...(done !== undefined ? { done } : {}),
      ...(boolFlag(args, "create-tag") ? { createTag: true } : {}),
      ...(boolFlag(args, "create-field") ? { createField: true } : {}),
    },
    (data) => `${formatNodeLine(data.node)}\n`,
  );
}
