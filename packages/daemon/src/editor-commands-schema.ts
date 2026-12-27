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
  create,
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
  setDateValue,
  setDone,
  setDoneStateMapping,
  setShowCheckbox,
  setTupleVertical,
  tagFromText,
  toggleCheckboxField,
  toggleDone,
  toggleShowCheckbox,
} from "@lode/core";
import { defineCommandHandlers, resolvePostMaterializeHost } from "./editor-commands-outline.ts";

export const schemaCommandHandlers = defineCommandHandlers({
  addTag(_workspace, command, exec) {
    return exec(addTag, command.nodes, command.tag);
  },
  removeTag(_workspace, command, exec) {
    return exec(removeTag, command.nodes, command.tag);
  },
  createAndApplyTag(_workspace, command, exec) {
    return exec(createAndApplyTag, command.nodes, command.name);
  },
  createSupertag(_workspace, command, exec) {
    return exec(createSupertag, command.name);
  },
  convertToSupertag(_workspace, command, exec) {
    return exec(convertToSupertag, command.nodes, command.owner);
  },
  tagFromText(workspace, command, exec) {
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
  },
  setShowCheckbox(_workspace, command, exec) {
    return exec(setShowCheckbox, command.nodes, command.show);
  },
  toggleShowCheckbox(_workspace, command, exec) {
    return exec(toggleShowCheckbox, command.nodes);
  },
  setDone(_workspace, command, exec) {
    return exec(setDone, command.nodes, command.done);
  },
  toggleDone(_workspace, command, exec) {
    return exec(toggleDone, command.nodes);
  },
  cycleDoneState(_workspace, command, exec) {
    return exec(cycleDoneState, command.nodes);
  },
  setDoneStateMapping(_workspace, command, exec) {
    return exec(setDoneStateMapping, command.supertag, { checked: command.checked, unchecked: command.unchecked });
  },
  clearDoneStateMapping(_workspace, command, exec) {
    return exec(clearDoneStateMapping, command.supertag);
  },
  configureField(_workspace, command, exec) {
    return exec(configureField, command.fieldAddress, command.patch);
  },
  addFieldOption(workspace, command, exec) {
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
  },
  addFieldOptionSource(_workspace, command, exec) {
    return exec(addFieldOptionSource, command.fieldAddress, command.source);
  },
  makeFieldDiscoverable(_workspace, command, exec) {
    return exec(makeFieldDiscoverable, command.fieldAddress);
  },
  setTupleVertical(_workspace, command, exec) {
    return exec(setTupleVertical, command.tupleAddress, command.vertical);
  },
  toggleCheckboxField(_workspace, command, exec) {
    return exec(toggleCheckboxField, command.tupleAddress);
  },
  createTuple(workspace, command, exec) {
    const tuple =
      command.configPatch !== undefined
        ? exec((scope) => {
            const created = createTuple(
              scope,
              command.parent,
              command.field,
              command.initialValue,
              command.todayIso,
              command.position,
            );
            if (created !== undefined) {
              const def = workspace.readNodeHeader(created).definition;
              if (def !== undefined) {
                configureField(scope, def, command.configPatch!);
              }
            }
            return created;
          })
        : exec(createTuple, command.parent, command.field, command.initialValue, command.todayIso, command.position);
    if (tuple === undefined) {
      return undefined;
    }
    const def = workspace.readNodeHeader(tuple).definition;
    return {
      tuple,
      key: workspace.readStableId(tuple),
      ...(def !== undefined ? { definition: def } : {}),
    };
  },
  becomeTuple(workspace, command, exec) {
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
  },
  replaceFieldValue(_workspace, command, exec) {
    return exec(replaceFieldValue, command.tupleAddress, command.value);
  },
  addFieldValue(_workspace, command, exec) {
    return exec(addFieldValue, command.tupleAddress, command.value);
  },
  pickFieldOption(_workspace, command, exec) {
    return exec(pickFieldOption, command.tupleAddress, command.option, command.mode);
  },
  createAndPickFieldOption(_workspace, command, exec) {
    return exec((scope) => {
      const option = addFieldOption(scope, command.fieldAddress, command.name);
      return option === undefined ? false : pickFieldOption(scope, command.tupleAddress, option, command.mode);
    });
  },
  setFieldDateValue(_workspace, command, exec) {
    return exec((scope) => {
      if (command.isoDate === "") {
        return command.valueNode !== undefined && setDateValue(scope, command.valueNode, "") !== undefined;
      }
      if (command.valueNode !== undefined) {
        return setDateValue(scope, command.valueNode, command.isoDate) !== undefined;
      }
      const created = create(scope, command.tupleAddress);
      return created !== undefined && setDateValue(scope, created, command.isoDate) !== undefined;
    });
  },
  addOptionalField(_workspace, command, exec) {
    return exec(addOptionalField, command.supertag, command.field);
  },
  createOptionalField(workspace, command, exec) {
    const created =
      command.configPatch !== undefined
        ? exec((scope) => {
            const result = createOptionalField(scope, command.supertag, command.name);
            if (result !== undefined) {
              configureField(scope, result.field, command.configPatch!);
            }
            return result;
          })
        : exec(createOptionalField, command.supertag, command.name);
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
  },
  removeOptionalField(_workspace, command, exec) {
    return exec(removeOptionalField, command.supertag, command.field);
  },
  moveFieldToOptional(_workspace, command, exec) {
    return exec(moveFieldToOptional, command.supertag, command.tuple);
  },
  promoteOptionalFieldToTemplate(_workspace, command, exec) {
    return exec(promoteOptionalFieldToTemplate, command.supertag, command.tuple);
  },
  insertOptionalField(_workspace, command, exec) {
    return exec(insertOptionalField, command.host, command.field);
  },
});
