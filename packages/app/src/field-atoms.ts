// Purpose: Resolves typed field input against effective options and binds pending references at commit.

import {
  DEFAULT_FIELD_CONFIG,
  setFieldValues,
  type CommandScope,
  type NodeAddress,
  withFieldConfigPatch,
  type FieldConfigPatch,
  type FieldValueAtom,
  type NodeId,
  type Workspace,
} from "@lode/core";
import { LodeAppError } from "./contract.ts";
import { plainName } from "./reads.ts";
import { normalizeIsoDateValue, parseCheckboxLiteral, resolveUniqueEntity } from "./resolve.ts";

export type PlannedInstance = Readonly<{ name: string; tags: readonly NodeId[] }>;
export type PlannedAtom = FieldValueAtom | Readonly<{ kind: "planned"; index: number }>;
type Candidate = { name: string } & ({ id: NodeId } | { index: number });

/** Only committed candidates have IDs. Pending options or earlier import rows bind in creation order. */
export function planFieldAtoms(
  workspace: Workspace,
  field: NodeId | undefined,
  values: readonly string[],
  plan: Readonly<{ config?: FieldConfigPatch; options?: readonly string[]; earlier?: readonly PlannedInstance[] }> = {},
): PlannedAtom[] {
  if (values.length === 0) {
    throw new LodeAppError("INVALID_INPUT", "A field write requires at least one value");
  }
  const current = field === undefined ? DEFAULT_FIELD_CONFIG : workspace.readFieldConfig(field);
  const config = plan.config === undefined ? current : withFieldConfigPatch(current, plan.config);
  if (config.dataType === "checkbox") {
    return values.map((value) => ({
      kind: "ref",
      id: parseCheckboxLiteral(value) ? workspace.system.yes : workspace.system.no,
    }));
  }
  if (config.dataType === "date") {
    return values.map((value) => ({ kind: "date", iso: normalizeIsoDateValue(value) }));
  }
  if (config.dataType !== "options" && config.dataType !== "instance") {
    return values.map((text) => ({ kind: "text", text }));
  }
  const candidates: Candidate[] = workspace.readFieldOptions(field, config).map((id) => ({
    id,
    name: plainName(workspace.readNodeHeader(id).name),
  }));
  const source = config.sourceSupertag;
  if (config.dataType === "options") {
    plan.options?.forEach((name, index) => candidates.push({ name, index }));
  } else if (source !== undefined) {
    plan.earlier?.forEach(({ name, tags }, index) => {
      if (tags.some((tag) => tag === source || workspace.matchesSupertag(tag, source))) {
        candidates.push({ name, index });
      }
    });
  }
  return values.map((text) => {
    const spec = text.trim();
    const match = spec === "" ? undefined : resolveUniqueEntity(candidates, spec, "field option");
    if (match === undefined) {
      return { kind: "text", text };
    }
    return "id" in match ? { kind: "ref", id: match.id } : { kind: "planned", index: match.index };
  });
}

export function applyFieldAtoms(
  scope: CommandScope,
  tuple: NodeAddress,
  atoms: readonly PlannedAtom[],
  created: readonly NodeId[],
  append = false,
): void {
  const bound = atoms.map((atom): FieldValueAtom => {
    if (atom.kind !== "planned") {
      return atom;
    }
    const id = created[atom.index];
    if (id === undefined) {
      throw new LodeAppError("INTERNAL", "A planned field value was not created");
    }
    return { kind: "ref", id };
  });
  if (setFieldValues(scope, tuple, bound, { append }) === undefined) {
    throw new LodeAppError("FORBIDDEN", "The field value list could not be updated");
  }
}
