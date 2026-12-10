// Purpose: Validates, formats, and evaluates visibility rules for field tuples without blocking edits.

import { nameOf, nameString } from "../graph/content.ts";
import { isFieldConfigContainer } from "../graph/field-containers.ts";
import type { Graph } from "../graph/graph.ts";
import { isHomepageContainer } from "../graph/homepage.ts";
import { isOptionalFieldsContainer } from "../graph/optional-fields.ts";
import { journalDateRead } from "../graph/presence.ts";
import { isSearchExpressionContainer } from "../graph/search-expression.ts";
import { isCustomJournalName } from "../journal/date.ts";
import { addressKey, isProjected, sameAddress, storedNode, type NodeAddress } from "../projection/address.ts";
import { isEmptyByValueAt } from "../projection/emptiness.ts";
import { associatedSubjectAt } from "../projection/holders.ts";
import { outlineLines } from "../projection/outline.ts";
import { childrenOf, definitionAt, isTupleAt, kindAt, nameKey, ownerAt, sourceAt } from "../projection/readers.ts";
import { resolveAddress } from "../projection/resolve.ts";
import { isFieldDefinitionAt, isSupertagAt, templatesAt } from "../projection/tag-reads.ts";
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

/** Whether every value slot of `tupleAddress` is empty (aligned with the reference `nr_tupleListValue.every(e => e.nr_isEmpty)`). */
export function isFieldValueEmpty(graph: Graph, tupleAddress: NodeAddress): boolean {
  const resolved = resolveAddress(graph, tupleAddress);
  if (!isTupleAt(graph, resolved)) {
    return true;
  }
  const values = childrenOf(graph, resolved).map((c) => resolveAddress(graph, c.node));
  return (
    values.length === 0 || values.every((v) => storedNode(v) === graph.system.emptyValue || isEmptyByValueAt(graph, v))
  );
}

/**
 * Matches the reference `isFieldVisibilityConfiguration`: field hiding is suppressed on descendants
 * of templates, field definitions, and configuration/search-expression containers, while a supertag
 * template itself still evaluates hide rules on inherited fields (exempting its own via `isOwnTemplateField`).
 */
export function isFieldVisibilityConfiguration(graph: Graph, host: NodeAddress): boolean {
  const resolved = resolveAddress(graph, host);
  if (isSupertagAt(graph, resolved)) {
    return false;
  }
  const seen = new Set<string>();
  for (let current: NodeAddress | undefined = resolved; current !== undefined; current = ownerAt(graph, current)) {
    const key = addressKey(current);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    if (isSupertagAt(graph, current) || isFieldDefinitionAt(graph, current)) {
      return true;
    }
    const kind = kindAt(graph, current);
    if (kind === "command" || kind === "metanode" || kind === "attrDef" || kind === "viewDef") {
      return true;
    }
    if (kind === "associatedData") {
      const subject = associatedSubjectAt(graph, current);
      if (subject !== undefined && kindAt(graph, subject) === "command") {
        return true;
      }
    }
    if (!isProjected(current)) {
      const id = storedNode(current);
      if (
        isFieldConfigContainer(graph, id) ||
        isOptionalFieldsContainer(graph, id) ||
        isSearchExpressionContainer(graph, id) ||
        isHomepageContainer(graph, id)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Matches the reference `tS(host, tuple)`: a supertag template's own direct fields (not inherited
 * from a parent supertag) are never hidden when viewing or editing that template.
 */
export function isOwnTemplateField(graph: Graph, host: NodeAddress, tupleAddress: NodeAddress): boolean {
  const resolvedHost = resolveAddress(graph, host);
  const resolvedTuple = resolveAddress(graph, tupleAddress);
  return (
    isSupertagAt(graph, resolvedHost) &&
    sameAddress(ownerAt(graph, resolvedTuple), resolvedHost) &&
    sourceAt(graph, resolvedTuple) === undefined
  );
}

/**
 * Decides whether a field tuple should be hidden in an outline according to its field definition's
 * `hideField` rule, aligned with the reference `shouldHideField` and `bxe` (`when-default`).
 */
export function shouldHideField(
  graph: Graph,
  tupleAddress: NodeAddress,
  options?: { readonly host?: NodeAddress; readonly isTemplateOrConfig?: boolean },
): boolean {
  if (options?.isTemplateOrConfig === true) {
    return false;
  }
  const resolved = resolveAddress(graph, tupleAddress);
  if (!isTupleAt(graph, resolved)) {
    return false;
  }
  const host =
    options?.host !== undefined
      ? resolveAddress(graph, options.host)
      : isProjected(resolved)
        ? resolveAddress(graph, resolved.instance)
        : ownerAt(graph, resolved);
  if (host !== undefined) {
    if (options?.isTemplateOrConfig === undefined && isFieldVisibilityConfiguration(graph, host)) {
      return false;
    }
    if (isOwnTemplateField(graph, host, resolved)) {
      return false;
    }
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
  if (config.hideField === "when-empty") {
    return isFieldValueEmpty(graph, resolved);
  }
  if (config.hideField === "when-not-empty") {
    return !isFieldValueEmpty(graph, resolved);
  }
  return config.hideField === "when-default" ? isTupleAtDefaultValue(graph, resolved, defAddress, host) : false;
}

function isTupleAtDefaultValue(
  graph: Graph,
  resolved: NodeAddress,
  defAddress: NodeAddress,
  host: NodeAddress | undefined,
): boolean {
  if (host === undefined) {
    return false;
  }
  const hostTemplates = templatesAt(graph, host);
  if (hostTemplates === undefined || hostTemplates.length === 0) {
    return false;
  }
  // Both `template` and `emptyField` projections are unmaterialized template ghosts (`e.isGhost` in the reference system).
  if (isProjected(resolved)) {
    return true;
  }
  const defKey = addressKey(defAddress);
  let defaultNames: string[] | undefined;
  for (const tpl of hostTemplates) {
    for (const line of outlineLines(graph, tpl)) {
      const candidate = resolveAddress(graph, line.node);
      if (!isTupleAt(graph, candidate)) {
        continue;
      }
      const candidateDef = definitionAt(graph, candidate);
      if (candidateDef !== undefined && addressKey(candidateDef) === defKey) {
        defaultNames = tupleValueDisplayNames(graph, candidate);
        break;
      }
    }
    if (defaultNames !== undefined) {
      break;
    }
  }
  if (defaultNames === undefined) {
    return false;
  }
  const actualNames = tupleValueDisplayNames(graph, resolved);
  return actualNames.length === defaultNames.length && actualNames.every((name, i) => name === defaultNames[i]);
}

function tupleValueDisplayNames(graph: Graph, tuple: NodeAddress): string[] {
  return childrenOf(graph, tuple).map((child) => valueDisplayNameKey(graph, resolveAddress(graph, child.node)));
}

/**
 * Locale-independent display-name key for `when-default` value comparison: encodes unrenamed day/month
 * journal nodes by their canonical `journalDate` identity (matching the reference `nr_nameOrComputedName → Qd`
 * distinction from plain text nodes that happen to share the stored ISO label) and falls back to `nameKey`.
 */
function valueDisplayNameKey(graph: Graph, value: NodeAddress): string {
  const id = storedNode(value);
  if (id === graph.system.emptyValue) {
    return "";
  }
  if (kindAt(graph, value) === "journalPart") {
    const journal = journalDateRead(graph, id);
    if (
      journal !== undefined &&
      (journal.granularity === "day" || journal.granularity === "month") &&
      !isCustomJournalName(journal, nameString(graph, id))
    ) {
      return `<journal ${journal.granularity}=${journal.date}/>`;
    }
  }
  return nameKey(graph, value);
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
