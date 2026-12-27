// Purpose: Executes tag, done-state, field, tuple, and optional-field commands for the Kernel Editor API.

import {
  addFieldOption,
  addFieldOptionSource,
  addFieldValue,
  addOptionalField,
  addTag,
  becomeTuple,
  clearDoneStateMapping,
  configureField,
  convertToSupertag,
  createAndApplyTag,
  createOptionalField,
  createSupertag,
  createTuple,
  cycleDoneState,
  insertOptionalField,
  makeFieldDiscoverable,
  moveFieldToOptional,
  pickFieldOption,
  promoteOptionalFieldToTemplate,
  removeOptionalField,
  removeTag,
  replaceFieldValue,
  setDone,
  setDoneStateMapping,
  setShowCheckbox,
  setTupleVertical,
  tagFromText,
  toggleCheckboxField,
  toggleDone,
  toggleShowCheckbox,
  type Workspace,
} from "@lode/core";
import { resolvePostMaterializeHost, type EditorExec } from "./editor-commands-outline.ts";
import type { EditorCommand, EditorCommandResultMap } from "./editor-contract.ts";

export type SchemaEditorCommand = Extract<
  EditorCommand,
  {
    kind:
      | "addTag"
      | "removeTag"
      | "createAndApplyTag"
      | "createSupertag"
      | "convertToSupertag"
      | "tagFromText"
      | "setShowCheckbox"
      | "toggleShowCheckbox"
      | "setDone"
      | "toggleDone"
      | "cycleDoneState"
      | "setDoneStateMapping"
      | "clearDoneStateMapping"
      | "configureField"
      | "addFieldOption"
      | "addFieldOptionSource"
      | "makeFieldDiscoverable"
      | "setTupleVertical"
      | "toggleCheckboxField"
      | "createTuple"
      | "becomeTuple"
      | "replaceFieldValue"
      | "addFieldValue"
      | "pickFieldOption"
      | "addOptionalField"
      | "createOptionalField"
      | "removeOptionalField"
      | "moveFieldToOptional"
      | "promoteOptionalFieldToTemplate"
      | "insertOptionalField";
  }
>;

export function runSchemaEditorCommand(
  workspace: Workspace,
  command: SchemaEditorCommand,
  exec: EditorExec,
): EditorCommandResultMap[SchemaEditorCommand["kind"]] {
  switch (command.kind) {
    case "addTag":
      return exec(addTag, command.nodes, command.tag);
    case "removeTag":
      return exec(removeTag, command.nodes, command.tag);
    case "createAndApplyTag":
      return exec(createAndApplyTag, command.nodes, command.name);
    case "createSupertag":
      return exec(createSupertag, command.name);
    case "convertToSupertag":
      return exec(convertToSupertag, command.nodes, command.owner);
    case "tagFromText": {
      if (command.expectedText !== undefined) {
        const currentText = workspace
          .readNodeHeader(command.host)
          .name.map((run) => run.text)
          .join("");
        if (currentText.slice(command.range.start, command.range.end) !== command.expectedText) {
          return { tag: undefined };
        }
      }
      const tag = exec(
        tagFromText,
        { host: command.host, start: command.range.start, end: command.range.end },
        command.tag,
      );
      const resolvedHost = resolvePostMaterializeHost(workspace, command.host, command.parent, command.hostKey);
      return { tag, ...(resolvedHost !== undefined ? { resolvedHost } : {}) };
    }
    case "setShowCheckbox":
      return exec(setShowCheckbox, command.nodes, command.show);
    case "toggleShowCheckbox":
      return exec(toggleShowCheckbox, command.nodes);
    case "setDone":
      return exec(setDone, command.nodes, command.done);
    case "toggleDone":
      return exec(toggleDone, command.nodes);
    case "cycleDoneState":
      return exec(cycleDoneState, command.nodes);
    case "setDoneStateMapping":
      return exec(setDoneStateMapping, command.supertag, { checked: command.checked, unchecked: command.unchecked });
    case "clearDoneStateMapping":
      return exec(clearDoneStateMapping, command.supertag);
    case "configureField":
      return exec(configureField, command.fieldAddress, command.patch);
    case "addFieldOption": {
      const node = exec(addFieldOption, command.fieldAddress, command.name);
      if (node === undefined) {
        return undefined;
      }
      const optionsContainer = workspace.readFieldOptionsContainer(command.fieldAddress);
      return {
        node,
        key: workspace.readStableId(node),
        ...(optionsContainer !== undefined ? { optionsContainerKey: workspace.readStableId(optionsContainer) } : {}),
      };
    }
    case "addFieldOptionSource":
      return exec(addFieldOptionSource, command.fieldAddress, command.source);
    case "makeFieldDiscoverable":
      return exec(makeFieldDiscoverable, command.fieldAddress);
    case "setTupleVertical":
      return exec(setTupleVertical, command.tupleAddress, command.vertical);
    case "toggleCheckboxField":
      return exec(toggleCheckboxField, command.tupleAddress);
    case "createTuple": {
      const tuple = exec(
        createTuple,
        command.parent,
        command.field,
        command.initialValue,
        command.todayIso,
        command.position,
      );
      return tuple === undefined ? undefined : { tuple, key: workspace.readStableId(tuple) };
    }
    case "becomeTuple": {
      const tuple = exec(becomeTuple, command.line, command.field, command.initialValue, command.todayIso);
      if (tuple === undefined) {
        return undefined;
      }
      const def = workspace.readNodeHeader(tuple).definition;
      return {
        tuple,
        key: workspace.readStableId(tuple),
        ...(def !== undefined ? { definition: def } : {}),
      };
    }
    case "replaceFieldValue":
      return exec(replaceFieldValue, command.tupleAddress, command.value);
    case "addFieldValue":
      return exec(addFieldValue, command.tupleAddress, command.value);
    case "pickFieldOption":
      return exec(pickFieldOption, command.tupleAddress, command.option, command.mode);
    case "addOptionalField":
      return exec(addOptionalField, command.supertag, command.field);
    case "createOptionalField": {
      const created = exec(createOptionalField, command.supertag, command.name);
      if (created === undefined) {
        return undefined;
      }
      const container = workspace.readSupertagOptionalFieldsContainer(command.supertag);
      return {
        field: created.field,
        tuple: created.tuple,
        tupleKey: workspace.readStableId(created.tuple),
        ...(container !== undefined ? { containerKey: workspace.readStableId(container) } : {}),
      };
    }
    case "removeOptionalField":
      return exec(removeOptionalField, command.supertag, command.field);
    case "moveFieldToOptional":
      return exec(moveFieldToOptional, command.supertag, command.tuple);
    case "promoteOptionalFieldToTemplate":
      return exec(promoteOptionalFieldToTemplate, command.supertag, command.tuple);
    case "insertOptionalField":
      return exec(insertOptionalField, command.host, command.field);
  }
}
