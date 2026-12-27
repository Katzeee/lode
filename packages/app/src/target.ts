// Purpose: Resolves symbolic, calendar-date, #Supertag, supertag, field, and NodeId targets against a Workspace.

import { findOrCreateJournalPart, storedNode, type CommandScope, type NodeId, type Workspace } from "@lode/core";
import { LodeAppError, type AppErrorCandidate } from "./contract.ts";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

export type ParentPlan = { kind: "node"; id: NodeId } | { kind: "date"; date: string };

export function todayIsoDate(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function normalizeIsoDateValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return "";
  }
  const parts = trimmed.split("/");
  if (parts.length > 2) {
    throw new LodeAppError(
      "INVALID_INPUT",
      `Invalid date value "${raw}". Expected YYYY-MM-DD or YYYY-MM-DD/YYYY-MM-DD.`,
    );
  }
  for (const part of parts) {
    if (!ISO_DATE.test(part)) {
      throw new LodeAppError(
        "INVALID_INPUT",
        `Invalid date value "${raw}". Expected YYYY-MM-DD or YYYY-MM-DD/YYYY-MM-DD.`,
      );
    }
    const check = new Date(`${part}T00:00:00Z`);
    if (!Number.isFinite(check.getTime()) || check.toISOString().slice(0, 10) !== part) {
      throw new LodeAppError("INVALID_INPUT", `Invalid calendar date "${part}".`);
    }
  }
  if (parts.length === 2 && parts[0]! > parts[1]!) {
    throw new LodeAppError("INVALID_INPUT", `Invalid date range "${raw}": start date must not exceed end date.`);
  }
  return trimmed;
}

export function normalizeJournalDate(input: string | undefined, now?: Date): string {
  const trimmed = input?.trim() ?? "";
  if (trimmed === "" || trimmed === "today") {
    return todayIsoDate(now);
  }
  if (!ISO_DATE.test(trimmed)) {
    throw new LodeAppError("INVALID_INPUT", `Invalid date "${trimmed}". Expected "today" or YYYY-MM-DD.`, {
      hint: 'Use "today" or an ISO calendar date like "2026-04-12".',
    });
  }
  const check = new Date(`${trimmed}T00:00:00Z`);
  if (!Number.isFinite(check.getTime()) || check.toISOString().slice(0, 10) !== trimmed) {
    throw new LodeAppError("INVALID_INPUT", `Invalid calendar date "${trimmed}".`, {
      hint: "Verify the month and day exist in the Gregorian calendar.",
    });
  }
  return trimmed;
}

export function isDateTarget(target: string): boolean {
  const trimmed = target.trim();
  return trimmed === "today" || ISO_DATE.test(trimmed);
}

/** Strips an optional leading `#` from a supertag reference (`#Anime` -> `Anime`). */
export function stripTagPrefix(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("#") ? trimmed.slice(1).trim() : trimmed;
}

/** Resolves a supertag by exact NodeId or case-insensitive name (accepting optional `#` prefix). */
export function resolveSupertagTarget(workspace: Workspace, rawTag: string): NodeId {
  const spec = stripTagPrefix(rawTag);
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Supertag name or id must not be empty");
  }
  const published = workspace.readPublishedSupertags();
  const exactPublished = published.find((entry) => entry.node === spec);
  if (exactPublished !== undefined) {
    return exactPublished.node;
  }
  if (workspace.canNavigateTo(spec as NodeId) && workspace.readNodeHeader(spec as NodeId).isSupertag) {
    return spec as NodeId;
  }
  const lowered = spec.toLowerCase();
  const matches = published.filter((entry) => entry.name.toLowerCase() === lowered);
  if (matches.length > 1) {
    const candidates: AppErrorCandidate[] = matches.map((entry) => ({ id: entry.node, name: entry.name }));
    throw new LodeAppError("CONFLICT", `Ambiguous supertag "${spec}" matches ${matches.length} supertags`, {
      hint: "Specify the exact supertag NodeId instead of its name.",
      candidates,
    });
  }
  if (matches.length === 1) {
    return matches[0]!.node;
  }
  throw new LodeAppError("NOT_FOUND", `Supertag not found: ${spec}`, {
    hint: 'Run "lode tag list" to inspect existing supertags, or create one with "lode tag create".',
  });
}

/** Resolves a field definition by exact NodeId or name, optionally scoped to a supertag (`onTag`). */
export function resolveFieldTarget(workspace: Workspace, rawField: string, onTag?: string): NodeId {
  const spec = rawField.trim();
  if (spec === "") {
    throw new LodeAppError("INVALID_INPUT", "Field name or id must not be empty");
  }
  if (workspace.canNavigateTo(spec as NodeId) && workspace.readNodeHeader(spec as NodeId).isFieldDefinition) {
    return spec as NodeId;
  }
  const lowered = spec.toLowerCase();
  if (onTag !== undefined && onTag.trim() !== "") {
    const tagId = resolveSupertagTarget(workspace, onTag);
    const scoped = new Map<NodeId, string>();
    for (const child of workspace.readChildStructure(tagId)) {
      if (child.isTuple && child.definition !== undefined) {
        const id = storedNode(child.definition);
        scoped.set(
          id,
          workspace
            .readNodeHeader(child.definition)
            .name.map((r) => r.text)
            .join(""),
        );
      }
    }
    for (const opt of workspace.readSupertagOptionalFields(tagId)) {
      if (!scoped.has(opt.field)) {
        scoped.set(
          opt.field,
          workspace
            .readNodeHeader(opt.field)
            .name.map((r) => r.text)
            .join(""),
        );
      }
    }
    const matches = [...scoped.entries()].filter(([, name]) => name.toLowerCase() === lowered);
    if (matches.length === 1) {
      return matches[0]![0];
    }
    if (matches.length > 1) {
      throw new LodeAppError("CONFLICT", `Ambiguous field "${spec}" on supertag "${onTag}"`, {
        hint: "Specify the exact field NodeId.",
        candidates: matches.map(([id, name]) => ({ id, name })),
      });
    }
  }

  const all = workspace.readAllFieldDefinitions();
  const byName = all.filter((entry) => entry.name.toLowerCase() === lowered);
  if (byName.length === 1) {
    return byName[0]!.node;
  }
  if (byName.length > 1) {
    const publishedOnly = byName.filter((entry) => entry.scope === "published");
    if (publishedOnly.length === 1 && onTag === undefined) {
      return publishedOnly[0]!.node;
    }
    throw new LodeAppError("CONFLICT", `Ambiguous field "${spec}" matches ${byName.length} field definitions`, {
      hint: 'Specify the exact field NodeId or pass "--on <supertag>".',
      candidates: byName.map((entry) => ({
        id: entry.node,
        name: entry.ownerTagName
          ? `${entry.name} (${entry.scope} on #${entry.ownerTagName})`
          : `${entry.name} (${entry.scope})`,
      })),
    });
  }
  throw new LodeAppError("NOT_FOUND", `Field definition not found: ${spec}`, {
    hint: 'Run "lode field list" to inspect field definitions, or create one with "lode field create".',
  });
}

/** Resolves a read target (`home`, `library`, `schema`, `trash`, `today`, `YYYY-MM-DD`, `#Tag`, or `NodeId`). */
export function resolveReadTarget(workspace: Workspace, rawTarget: string, now?: Date): NodeId {
  const target = rawTarget.trim();
  if (target === "") {
    throw new LodeAppError("INVALID_INPUT", "Target address must not be empty");
  }
  switch (target) {
    case "home":
      return workspace.system.home;
    case "library":
      return workspace.system.library;
    case "schema":
      return workspace.system.schema;
    case "trash":
      return workspace.system.trash;
    default:
      break;
  }
  if (target.startsWith("#")) {
    return resolveSupertagTarget(workspace, target);
  }
  if (isDateTarget(target)) {
    const date = normalizeJournalDate(target, now);
    const found = workspace.findJournalPart(date, "day");
    if (found === undefined) {
      throw new LodeAppError("NOT_FOUND", `Journal entry for ${date} does not exist yet`, {
        hint: 'Use "lode journal --create" or "lode journal --add <text>" to create this journal day.',
      });
    }
    return found;
  }
  const id = target as NodeId;
  if (!workspace.canNavigateTo(id)) {
    throw new LodeAppError("NOT_FOUND", `Node not found: ${target}`, {
      hint: 'Use "home", "library", "schema", "trash", "today", YYYY-MM-DD, #Supertag, or a valid NodeId.',
    });
  }
  return id;
}

/** Plans a write destination outside a command scope so journal dates materialize cleanly on commit. */
export function planWriteParent(workspace: Workspace, rawTarget: string, now?: Date): ParentPlan {
  const target = rawTarget.trim();
  if (target === "") {
    throw new LodeAppError("INVALID_INPUT", "Target address must not be empty");
  }
  return isDateTarget(target)
    ? { kind: "date", date: normalizeJournalDate(target, now) }
    : { kind: "node", id: resolveReadTarget(workspace, target, now) };
}

/** Materializes a previously planned write parent inside a command scope. */
export function resolvePlannedParent(scope: CommandScope, plan: ParentPlan): NodeId {
  return plan.kind === "date" ? findOrCreateJournalPart(scope, plan.date, "day") : plan.id;
}
