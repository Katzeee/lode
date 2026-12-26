// Purpose: Resolves read addresses and plans write parents (symbolic, calendar-date, and NodeId) against a Workspace replica.

import { findOrCreateJournalPart, type CommandScope, type NodeId, type Workspace } from "@lode/core";
import { LodeAppError } from "./contract.ts";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

export type ParentPlan = { kind: "node"; id: NodeId } | { kind: "date"; date: string };

export function todayIsoDate(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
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

/** Resolves a read target (`home`, `library`, `schema`, `trash`, `today`, `YYYY-MM-DD`, or `NodeId`). */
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
  if (isDateTarget(target)) {
    const date = normalizeJournalDate(target, now);
    const found = workspace.findJournalPart(date, "day");
    if (found === undefined) {
      throw new LodeAppError("NOT_FOUND", `Journal entry for ${date} does not exist yet`, {
        hint: 'Pass "--create" or "--add <text>" to create this journal day.',
      });
    }
    return found;
  }
  const id = target as NodeId;
  if (!workspace.canNavigateTo(id)) {
    throw new LodeAppError("NOT_FOUND", `Node not found: ${target}`, {
      hint: 'Use "home", "library", "schema", "trash", "today", YYYY-MM-DD, or a valid NodeId.',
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
