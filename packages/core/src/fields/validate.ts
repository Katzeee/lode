// Purpose: Validates, formats, and evaluates visibility rules for field tuples without blocking edits.

import { nameOf, nameString } from "../graph/content.ts";
import type { Graph } from "../graph/graph.ts";
import { isProjected, storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { ANCHOR, inlineDates, parseIsoDateMark } from "../store/text.ts";
import { templates } from "../tags/templates.ts";
import { readFieldConfig } from "./reads.ts";
import type { FieldValidationResult } from "./types.ts";

// Reference regexes (`au` and `Tle`) for number and integer validation.
const NUMBER_PATTERN = /^(-( ?))?[0-9,._-]*$/;
const INTEGER_PATTERN = /^(-( ?))?[0-9_-]*$/;

/**
 * Non-blocking field value validation aligned with the reference system (`TTt`). Never prevents editing
 * or saving; returns a warning or error descriptor when the primary value violates the field's config.
 */
export function validateFieldValue(graph: Graph, tupleAddress: NodeAddress): FieldValidationResult | undefined {
  const resolved = resolveAddress(graph, tupleAddress);
  if (!isTupleAt(graph, resolved)) {
    return undefined;
  }
  const defAddress = definitionAt(graph, resolved);
  if (defAddress === undefined) {
    return undefined;
  }
  const config = readFieldConfig(graph, defAddress);
  const firstChild = childrenOf(graph, resolved)[0];
  const primary = firstChild === undefined ? undefined : resolveAddress(graph, firstChild.node);
  const empty =
    primary === undefined || storedNode(primary) === graph.system.emptyValue || isEmptyByValueAt(graph, primary);

  if (config.required && config.dataType !== "checkbox" && empty) {
    return { severity: "warning", code: "required" };
  }
  if (empty || config.dataType === "plain" || config.dataType === "options" || config.dataType === "checkbox") {
    return undefined;
  }

  const primaryId = storedNode(primary);

  if (config.dataType === "instance") {
    return (templates(graph, primaryId)?.length ?? 0) > 0
      ? undefined
      : { severity: "warning", code: "invalid-instance" };
  }

  if (config.dataType === "date") {
    const dates = inlineDates(nameOf(graph, primaryId));
    const extraText = nameString(graph, primaryId).replaceAll(ANCHOR, "").trim();
    if (dates.length !== 1 || extraText !== "") {
      return { severity: "warning", code: "invalid-date" };
    }
    const parsed = parseIsoDateMark(dates[0]!);
    if (parsed === undefined) {
      return { severity: "warning", code: "invalid-date" };
    }
    return parsed.end !== undefined && parsed.end < parsed.start
      ? { severity: "warning", code: "invalid-date-range" }
      : undefined;
  }

  const text = nameString(graph, primaryId).trim();
  if (text === "") {
    return undefined;
  }

  if (config.dataType === "integer") {
    if (!INTEGER_PATTERN.test(text) || !/\d/.test(text)) {
      return { severity: "error", code: "invalid-integer" };
    }
    const parsed = parseFloat(text.replace(/\s+/g, "").replace(/_/g, ""));
    if (config.minValue !== undefined && parsed < config.minValue) {
      return { severity: "warning", code: "below-min", min: config.minValue };
    }
    return config.maxValue !== undefined && parsed > config.maxValue
      ? { severity: "warning", code: "above-max", max: config.maxValue }
      : undefined;
  }

  if (config.dataType === "number") {
    if (!NUMBER_PATTERN.test(text) || !/\d/.test(text)) {
      return { severity: "error", code: "invalid-number" };
    }
    const parsed = parseFloat(text.replace(/\s+/g, "").replace(/[,_]/g, ""));
    if (!Number.isFinite(parsed)) {
      return { severity: "error", code: "invalid-number" };
    }
    if (config.minValue !== undefined && parsed < config.minValue) {
      return { severity: "warning", code: "below-min", min: config.minValue };
    }
    return config.maxValue !== undefined && parsed > config.maxValue
      ? { severity: "warning", code: "above-max", max: config.maxValue }
      : undefined;
  }

  if (config.dataType === "url") {
    return isValidUrl(text) || kindAt(graph, primary) === "url"
      ? undefined
      : { severity: "warning", code: "invalid-url" };
  }

  if (config.dataType === "email") {
    const parts = text.split("@");
    return parts.length === 2 && parts[0]!.length > 0 && parts[1]!.length > 0
      ? undefined
      : { severity: "warning", code: "invalid-email" };
  }

  return undefined;
}

/** Formats the primary value of a tuple for compact display/sorting (inline dates or plain text). */
export function formatFieldValue(graph: Graph, tupleAddress: NodeAddress): string {
  const resolved = resolveAddress(graph, tupleAddress);
  if (!isTupleAt(graph, resolved)) {
    return "";
  }
  const firstChild = childrenOf(graph, resolved)[0];
  if (firstChild === undefined) {
    return "";
  }
  const primaryId = storedNode(resolveAddress(graph, firstChild.node));
  if (primaryId === graph.system.emptyValue) {
    return "";
  }
  const dates = inlineDates(nameOf(graph, primaryId));
  return dates.length > 0 ? dates.join(", ") : nameString(graph, primaryId).trim();
}

/**
 * Decides whether a field tuple should be hidden in an outline according to its field definition's
 * `hideField` rule. Always returns `false` inside template/configuration roots (`isTemplateOrConfig`).
 */
export function shouldHideField(
  graph: Graph,
  tupleAddress: NodeAddress,
  options?: { readonly isTemplateOrConfig?: boolean },
): boolean {
  if (options?.isTemplateOrConfig) {
    return false;
  }
  const resolved = resolveAddress(graph, tupleAddress);
  if (!isTupleAt(graph, resolved)) {
    return false;
  }
  const defAddress = definitionAt(graph, resolved);
  if (defAddress === undefined) {
    return false;
  }
  const config = readFieldConfig(graph, defAddress);
  if (config.hideField === "never") {
    return false;
  }
  if (config.hideField === "always") {
    return true;
  }
  const values = childrenOf(graph, resolved).map((c) => resolveAddress(graph, c.node));
  const empty =
    values.length === 0 || values.every((v) => storedNode(v) === graph.system.emptyValue || isEmptyByValueAt(graph, v));
  if (config.hideField === "when-empty") {
    return empty;
  }
  if (config.hideField === "when-not-empty") {
    return !empty;
  }
  return config.hideField === "when-default" ? isProjected(resolved) && resolved.mode === "template" : false;
}

function isValidUrl(value: string): boolean {
  if (value.includes(" ")) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol !== "" && (value.includes("://") || parsed.protocol === "mailto:");
  } catch {
    return false;
  }
}
