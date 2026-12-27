// Purpose: Formats Supertag, Field Definition, Homepage Tab, Option, and LiveSearch CLI human output.

import type {
  DoneMappingRuleSummary,
  FieldDetail,
  FieldListResult,
  FieldOptionListResult,
  QueryEvalResult,
  QueryRunResult,
  TagDetail,
  TagListResult,
  TagTabListResult,
} from "@lode/client";
import { formatNodeLine } from "./format.ts";

export function formatTagList(result: TagListResult): string {
  if (result.tags.length === 0) {
    return "No supertags.\n";
  }
  return `${result.tags
    .map((tag) => {
      const ext = tag.extends.length > 0 ? ` extends ${tag.extends.map((p) => `#${p.name}`).join(", ")}` : "";
      return `#${tag.name || "(untitled)"}${ext}  (${tag.id})`;
    })
    .join("\n")}\n`;
}

function formatDoneRule(rule: DoneMappingRuleSummary): string {
  return rule.action === "clear"
    ? `${rule.fieldName}: clear`
    : `${rule.fieldName} = ${rule.values.map((v) => v.name || v.id).join(", ")}`;
}

export function formatTagDetail(tag: TagDetail): string {
  const ext = tag.extends.length > 0 ? ` extends ${tag.extends.map((p) => `#${p.name}`).join(", ")}` : "";
  const lines: string[] = [`#${tag.name || "(untitled)"}${ext}  (${tag.id})`];
  lines.push(`  checkbox: ${tag.showCheckbox ? "on" : "off"}`);
  if (tag.templateFields.length > 0) {
    lines.push("  template fields:");
    for (const f of tag.templateFields) {
      const val = f.values.length > 0 ? ` = ${f.values.join(", ")}` : "";
      lines.push(`    - ${f.fieldName} [${f.dataType}]${val}  (${f.fieldId})`);
    }
  }
  if (tag.optionalFields.length > 0) {
    lines.push("  optional fields:");
    for (const f of tag.optionalFields) {
      const src = f.inherited ? ` (from #${f.sourceTagName})` : "";
      lines.push(`    - ${f.fieldName} [${f.dataType}/${f.cardinality}]${src}  (${f.fieldId})`);
    }
  }
  if (tag.templateChildren.length > 0) {
    lines.push("  template children:");
    for (const child of tag.templateChildren) {
      lines.push(`    - ${formatNodeLine(child)}`);
    }
  }
  if (tag.doneMapping.checked.length > 0 || tag.doneMapping.unchecked.length > 0) {
    lines.push("  done mapping:");
    for (const rule of tag.doneMapping.checked) {
      lines.push(`    on-done: ${formatDoneRule(rule)}`);
    }
    for (const rule of tag.doneMapping.unchecked) {
      lines.push(`    on-open: ${formatDoneRule(rule)}`);
    }
  }
  if (tag.tabs.length > 0) {
    lines.push("  homepage tabs:");
    for (const tab of tag.tabs) {
      const meta = tab.viewType !== undefined ? `${tab.kind}/${tab.viewType}` : tab.kind;
      const expr = tab.expression !== undefined && tab.expression !== "" ? ` — ${tab.expression}` : "";
      lines.push(`    - ${tab.name || "(untitled)"} [${meta}]${expr}  (${tab.id})`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function formatTagTabs(result: TagTabListResult): string {
  if (result.tabs.length === 0) {
    return `No homepage tabs on #${result.tag.name}.\n`;
  }
  return `${result.tabs
    .map((tab, idx) => {
      const meta = tab.viewType !== undefined ? `${tab.kind}/${tab.viewType}` : tab.kind;
      const expr = tab.expression !== undefined && tab.expression !== "" ? ` — ${tab.expression}` : "";
      return `${idx}. ${tab.name || "(untitled)"} [${meta}]${expr}  (${tab.id})`;
    })
    .join("\n")}\n`;
}

export function formatFieldList(result: FieldListResult): string {
  if (result.fields.length === 0) {
    return "No fields found.\n";
  }
  return `${result.fields
    .map((field) => {
      const scopeLabel = field.ownerTag !== undefined ? `${field.scope}(#${field.ownerTag.name})` : field.scope;
      const source = field.sourceSupertag !== undefined ? ` -> #${field.sourceSupertag.name}` : "";
      return `${field.name || "(untitled)"} [${field.dataType}/${field.cardinality}${source}] [${scopeLabel}]  (${field.id})`;
    })
    .join("\n")}\n`;
}

export function formatFieldDetail(field: FieldDetail): string {
  const scopeLabel = field.ownerTag !== undefined ? `${field.scope} on #${field.ownerTag.name}` : field.scope;
  const lines: string[] = [
    `${field.name || "(untitled)"} [${field.dataType}/${field.cardinality}] [${scopeLabel}]  (${field.id})`,
  ];
  if (field.sourceSupertag !== undefined) {
    lines.push(`  source supertag: #${field.sourceSupertag.name} (${field.sourceSupertag.id})`);
  }
  const flags: string[] = [];
  if (field.required) {
    flags.push("required");
  }
  if (field.hideField !== "never") {
    flags.push(`hide=${field.hideField}`);
  }
  if (field.dataType === "options") {
    flags.push(`autocollect=${field.autocollect ? "on" : "off"}`);
  }
  if (field.minValue !== undefined) {
    flags.push(`min=${field.minValue}`);
  }
  if (field.maxValue !== undefined) {
    flags.push(`max=${field.maxValue}`);
  }
  if (field.autoInit !== "none") {
    flags.push(`autoInit=${field.autoInit}`);
  }
  if (flags.length > 0) {
    lines.push(`  config: ${flags.join(", ")}`);
  }
  if (field.options.length > 0) {
    lines.push("  options:");
    for (const opt of field.options) {
      lines.push(`    - ${opt.name || "(untitled)"}  (${opt.id})`);
    }
  }
  if (field.optionSources.length > 0) {
    lines.push("  option sources:");
    for (const src of field.optionSources) {
      lines.push(`    - ${src.name || "(untitled)"}  (${src.id})`);
    }
  }
  if (field.usage.supertags.length > 0 || field.usage.nodeCount > 0) {
    const tags = field.usage.supertags.map((t) => `#${t.name}`).join(", ");
    lines.push(
      `  usage: ${field.usage.nodeCount} node(s), ${field.usage.tupleCount} tuple(s)${tags ? `; supertags: ${tags}` : ""}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export function formatFieldOptions(result: FieldOptionListResult): string {
  return result.options.length === 0
    ? `No options for ${result.field.name}.\n`
    : `${result.options.map((opt) => `- ${opt.name || "(untitled)"}  (${opt.id})`).join("\n")}\n`;
}

export function formatQueryRunResult(result: QueryRunResult): string {
  const lines: string[] = [`${result.searchNode.name || result.searchNode.id}: ${result.expression}`];
  if (result.matches.length === 0) {
    lines.push("No matches.");
  } else {
    for (const match of result.matches) {
      lines.push(`- ${formatNodeLine(match)}`);
    }
  }
  if (result.nextCursor !== undefined) {
    lines.push(`... more results available (--cursor ${result.nextCursor})`);
  }
  return `${lines.join("\n")}\n`;
}

export function formatQueryEvalResult(result: QueryEvalResult): string {
  if (result.matches.length === 0) {
    return "No matches.\n";
  }
  const lines = result.matches.map((match) => `- ${formatNodeLine(match)}`);
  if (result.nextCursor !== undefined) {
    lines.push(`... more results available (--cursor ${result.nextCursor})`);
  }
  return `${lines.join("\n")}\n`;
}
