// Purpose: Guards DOM-free field UI helpers, horizontal/vertical tuple tree projection, hidden-field partitioning, `>` shortcut guards, and field/search Command Registry routing.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import {
  Workspace,
  addFieldOption,
  addTag,
  becomeTuple,
  configureField,
  convertToSearch,
  create,
  createOptionalField,
  createSupertag,
  createTuple,
  deleteOccurrence,
  editLineText,
  editText,
  makeFieldDiscoverable,
  removeTag,
  setDateValue,
  setTupleVertical,
  storedNode,
  toggleCheckboxField,
  type NodeAddress,
} from "@lode/core";
import { buildPickerNodeData, executeEditorQuery } from "@lode/daemon/editor-runtime";
import { createTranslator } from "../i18n/index.ts";
import { createPinFor } from "./commands/pin.ts";
import { executeRegistryCommand, resolveCommandLineItems } from "./commands/registry.ts";
import { buildPageHeaderTarget } from "./commands/targets.ts";
import {
  buildCommandTargetMetaQuery,
  GLOBAL_COMMAND_TARGET,
  type CommandContext,
  type CommandTarget,
  type HiddenFieldCommands,
} from "./commands/types.ts";
import type { EditorWorkspace } from "./editor-workspace.ts";
import {
  canTriggerBecomeTuple,
  canTriggerDraftBecomeTuple,
  extractTupleDateIso,
  extractTupleHttpUrl,
  formatValidationMessage,
  isCheckboxTupleChecked,
} from "./field-helpers.ts";
import { canHideFieldRow, HiddenFieldsController } from "./hidden-fields-state.ts";
import { inlineDateDayIso, inlineDateItems, lineDocument, lineSchema } from "./line-document.ts";
import {
  editorAttributes,
  handleLinePaste,
  type CompositionState,
  type LineEditorProps,
} from "./line-editor-events.ts";
import { FocusScopeRegistry, KeymapDispatcher } from "@cairn/input";
import { dispatchDesktopKeyDown, type KeyDispatchScopeData } from "./desktop-key-dispatcher.ts";
import { DEFAULT_DESKTOP_KEYMAP } from "./keybindings.ts";
import { createLineEditorFocusTarget, type LineAction } from "./line-shortcuts.ts";
import { DesktopVimHost } from "./vim-host.ts";
import { buildNodePickerItem, filterAndRankNodePickerItems, matchesNodePickerQuery } from "./node-picker-data.ts";
import { viewToolbarCapabilities } from "./node-view-helpers.ts";
import { buildPageBreadcrumbs } from "./page-breadcrumbs.ts";
import { buildTestOutlineTree, createTestEditorWorkspace } from "./test-editor-transport.ts";
import { applyTreeReconcile, type ReconcileCache } from "./tree-reconcile.ts";
import { readUiPreferences, resetUiPreferences } from "./ui-preferences.ts";
import { defaultViewToolbarVisible } from "./view-toolbar-controller.ts";
import { pathKeyOf, plainText, runsTextLength, type NodePath, type TreeRow } from "./workspace-helpers.ts";

function rowTarget(
  root: NodeAddress,
  row: TreeRow | undefined,
  options: Readonly<{
    rootPath?: NodePath;
    inTableCell?: boolean;
    hiddenFields?: HiddenFieldCommands;
    onToggleExpand?: (pathKey: string, open: boolean) => void;
    onOpenQueryEditor?: (pathKey: string) => void;
  }> = {},
): CommandTarget {
  const rows = row === undefined ? [] : [row];
  return {
    nodes: row === undefined ? undefined : { addresses: [row.line.node], editable: true },
    expandable:
      row !== undefined && options.onToggleExpand !== undefined
        ? {
            canExpand: row.canExpand,
            expanded: row.expanded,
            setExpanded: (open) => options.onToggleExpand!(row.pathKey, open),
          }
        : undefined,
    hiddenFields:
      row !== undefined && options.hiddenFields !== undefined
        ? {
            host: row.line.kind === "tuple" ? row.line.parent : row.line.node,
            hostPathKey: row.line.kind === "tuple" ? pathKeyOf(row.path.slice(0, -1)) : row.pathKey,
            sectionPath: row.path,
            commands: options.hiddenFields,
          }
        : undefined,
    rowContext:
      row === undefined
        ? undefined
        : {
            rows,
            singleRow: row,
            root,
            rootPath: options.rootPath,
            isTrashRoot: false,
            inTableCell: options.inTableCell,
            restoreCaret: () => {},
            openQueryEditor: options.onOpenQueryEditor,
          },
  };
}

function makeContext(
  workspace: Workspace,
  editor: EditorWorkspace,
  overrides: Partial<CommandContext> = {},
): CommandContext {
  const base: CommandContext = {
    replica: editor,
    closing: false,
    target: GLOBAL_COMMAND_TARGET,
    pinFor: createPinFor(editor, workspace.readNavigation("pinned")),
    toolbar: {
      isVisible: (_key, fallback) => fallback,
      openPanelFor: () => null,
      showToolbar: () => {},
      hideToolbar: () => {},
      openPanel: () => {},
      setPanelOpen: () => {},
    },
    ui: {
      openNode: () => {},
      openConfigure: () => {},
      openDebugInspector: () => {},
      openToday: () => {},
      openSearch: () => {},
      openCommandLine: () => {},
      goBack: () => {},
      goForward: () => {},
      canGoBack: false,
      canGoForward: false,
      focusSidebar: () => false,
      focusMain: () => false,
      focusNextRegion: () => false,
      openAddTag: () => {},
      openAlias: () => {},
      openCreateSupertag: () => {},
      copyReference: () => {},
      history: () => {},
    },
    t: createTranslator("en"),
    ...overrides,
  };
  if (base.meta !== undefined) {
    return base;
  }
  const q = buildCommandTargetMetaQuery(base);
  return q === undefined ? base : { ...base, meta: executeEditorQuery(workspace, q) };
}

test("horizontal tuples stay unexpanded in buildTestOutlineTree while vertical tuples expose children", () => {
  const replica = Workspace.create(1n, { name: "TupleTreeTest" });
  try {
    const parent = replica.execute(create, replica.system.home)!;
    replica.execute(editText, parent, [{ insert: "Project" }]);
    const leaf = replica.execute(create, parent)!;
    const tuple = replica.execute(becomeTuple, { parent, node: leaf }, { name: "Status" }, "Active")!;

    const horizontal = buildTestOutlineTree(replica, parent);
    strictEqual(horizontal.roots.length, 1);
    strictEqual(horizontal.roots[0]!.canExpand, false);
    strictEqual(horizontal.roots[0]!.expanded, false);
    strictEqual(horizontal.roots[0]!.children.length, 0);

    ok(replica.execute(setTupleVertical, tuple, true));
    const vertical = buildTestOutlineTree(replica, parent);
    strictEqual(vertical.roots[0]!.canExpand, true);
    strictEqual(vertical.roots[0]!.expanded, true);
    strictEqual(vertical.roots[0]!.children.length, 1);
  } finally {
    replica.close();
  }
});

test("HiddenFieldsController and buildTestOutlineTree unify visible rows, preserve reveal across materialization/edits, and invalidate reconciled rows", () => {
  const { workspace: replica, editor, buildTree, close } = createTestEditorWorkspace("HiddenFieldsUnifiedTest");
  try {
    const tag = replica.execute(createSupertag, "Task");
    const notesLeaf = replica.execute(create, tag)!;
    const notesTpl = replica.execute(becomeTuple, { parent: tag, node: notesLeaf }, { name: "Notes" }, "")!;
    const notesDef = replica.readOutline(tag).rows.find((r) => r.node === notesTpl)!.definition!;
    ok(replica.execute(configureField, notesDef, { hideField: "when-default" }));

    const sevLeaf = replica.execute(create, tag)!;
    const sevTpl = replica.execute(becomeTuple, { parent: tag, node: sevLeaf }, { name: "Severity" }, "High")!;
    const sevDef = replica.readOutline(tag).rows.find((r) => r.node === sevTpl)!.definition!;
    ok(replica.execute(configureField, sevDef, { hideField: "when-default" }));

    const inst = replica.execute(create, replica.system.home)!;
    replica.execute(editText, inst, [{ insert: "Ship v1" }]);
    ok(replica.execute(addTag, [inst], tag));
    const childNote = replica.execute(create, inst)!;
    replica.execute(editText, childNote, [{ insert: "Daily notes" }]);

    // Direct field configured `when-not-empty` starts empty (visible) and must NOT disappear mid-edit when typed into.
    const directLeaf = replica.execute(create, inst)!;
    const directTuple = replica.execute(becomeTuple, { parent: inst, node: directLeaf }, { name: "Scratch" }, "")!;
    const directDef = replica.readOutline(inst).rows.find((r) => r.node === directTuple)!.definition!;
    ok(replica.execute(configureField, directDef, { hideField: "when-not-empty" }));

    const controller = new HiddenFieldsController();
    const cacheRef: { current: ReconcileCache | undefined } = { current: undefined };
    const expanded = new Map([[pathKeyOf([replica.system.home, inst]), true]]);

    // Initial build: both `when-default` template fields (empty projection + materialized "High") are hidden
    // and omitted from `visible`, while `Daily notes` and empty `Scratch` stay visible.
    const step1 = applyTreeReconcile(
      cacheRef,
      editor,
      buildTree(replica.system.home, { expanded, hiddenFields: controller }),
    );
    const instRow1 = step1.roots.find((row) => row.line.node === inst)!;
    deepStrictEqual(
      instRow1.children.map((r) => plainText(r.line.name)),
      ["Daily notes", "Scratch"],
    );
    deepStrictEqual(
      instRow1.hiddenFields.map((item) => [plainText(item.line.name), item.hasValue]),
      [
        ["Notes", false],
        ["Severity", true],
      ],
    );
    strictEqual(
      step1.visible.some((r) => plainText(r.line.name) === "Notes" || plainText(r.line.name) === "Severity"),
      false,
    );

    // Typing into initially-visible `Scratch` (when-not-empty) keeps it visible instead of hiding mid-keystroke.
    const scratchVal = replica.readOutline(directTuple).rows[0]!.node;
    replica.execute(editText, scratchVal, [{ insert: "Draft" }]);
    const step2 = applyTreeReconcile(
      cacheRef,
      editor,
      buildTree(replica.system.home, { expanded, hiddenFields: controller }),
    );
    const instRow2 = step2.roots.find((row) => row.line.node === inst)!;
    deepStrictEqual(
      instRow2.children.map((r) => plainText(r.line.name)),
      ["Daily notes", "Scratch"],
    );

    // Clicking `+ Notes` reveals it by definition key and invalidates parent TreeRow reference in reconcile.
    const notesItem = instRow2.hiddenFields.find((i) => plainText(i.line.name) === "Notes")!;
    ok(controller.showField(instRow2.pathKey, notesItem.fieldKey));
    const step3 = applyTreeReconcile(
      cacheRef,
      editor,
      buildTree(replica.system.home, { expanded, hiddenFields: controller }),
    );
    const instRow3 = step3.roots.find((row) => row.line.node === inst)!;
    ok(instRow3 !== instRow2);
    deepStrictEqual(
      instRow3.children.map((r) => plainText(r.line.name)),
      ["Notes", "Daily notes", "Scratch"],
    );
    deepStrictEqual(
      instRow3.hiddenFields.map((i) => plainText(i.line.name)),
      ["Severity"],
    );

    // Materializing `Notes` (projected -> real stored tuple) keeps it revealed because key is field definition.
    const projectedNotes = instRow3.children[0]!.line.node;
    const projectedNotesVal = replica.readOutline(projectedNotes).rows[0]!.node;
    replica.execute(editText, projectedNotesVal, [{ insert: "Important" }]);
    const step4 = applyTreeReconcile(
      cacheRef,
      editor,
      buildTree(replica.system.home, { expanded, hiddenFields: controller }),
    );
    const instRow4 = step4.roots.find((row) => row.line.node === inst)!;
    deepStrictEqual(
      instRow4.children.map((r) => plainText(r.line.name)),
      ["Notes", "Daily notes", "Scratch"],
    );

    // `Reset hide field state` re-evaluates rules from scratch: `Scratch` (now non-empty) hides, `Notes` (non-default) stays visible.
    ok(controller.setHideFieldState(instRow4.pathKey, "reset"));
    const step5 = applyTreeReconcile(
      cacheRef,
      editor,
      buildTree(replica.system.home, { expanded, hiddenFields: controller }),
    );
    const instRow5 = step5.roots.find((row) => row.line.node === inst)!;
    deepStrictEqual(
      instRow5.children.map((r) => plainText(r.line.name)),
      ["Notes", "Daily notes"],
    );
    deepStrictEqual(
      instRow5.hiddenFields.map((i) => plainText(i.line.name)),
      ["Severity", "Scratch"],
    );

    // Supertag template never hides its own direct fields.
    const tagTree = buildTree(tag, { hiddenFields: controller });
    strictEqual(tagTree.hiddenRoots.length, 0);
    strictEqual(tagTree.roots.length, 2);
  } finally {
    close();
  }
});

test("hidden-field Command Registry commands align with reference visibility actions and collapseHiddenFields preference", () => {
  resetUiPreferences();
  const { workspace: replica, editor, buildTree, close } = createTestEditorWorkspace("HiddenFieldCommandsTest");
  try {
    strictEqual(readUiPreferences().collapseHiddenFields, false);

    const tag = replica.execute(createSupertag, "Issue");
    const f1Leaf = replica.execute(create, tag)!;
    const f1Tpl = replica.execute(becomeTuple, { parent: tag, node: f1Leaf }, { name: "EmptyField" }, "")!;
    const f1Def = replica.readOutline(tag).rows.find((r) => r.node === f1Tpl)!.definition!;
    ok(replica.execute(configureField, f1Def, { hideField: "when-empty" }));

    const f2Leaf = replica.execute(create, tag)!;
    const f2Tpl = replica.execute(becomeTuple, { parent: tag, node: f2Leaf }, { name: "FilledField" }, "Open")!;
    const f2Def = replica.readOutline(tag).rows.find((r) => r.node === f2Tpl)!.definition!;
    strictEqual(replica.readFieldConfig(f2Def).hideField, "never");

    const inst = replica.execute(create, replica.system.home)!;
    replica.execute(editText, inst, [{ insert: "Bug 1" }]);
    ok(replica.execute(addTag, [inst], tag));

    const controller = new HiddenFieldsController();
    const rootPath = [replica.readStableId(inst)];
    const rootPathKey = pathKeyOf(rootPath);
    const hiddenFieldCommands: HiddenFieldCommands = {
      hideField: (parentPathKey, fieldKey) => void controller.hideField(parentPathKey, fieldKey),
      setHideFieldState: (_parent, parentPathKey, action) => void controller.setHideFieldState(parentPathKey, action),
      getParentMeta: (parentPathKey) => controller.getParentMeta(parentPathKey),
      findNearestHiddenSection: (path) => controller.findNearestHiddenSection(path),
      isHiddenSectionExpanded: (parentPathKey) => controller.isSectionExpanded(parentPathKey),
      toggleHiddenSectionExpanded: (parentPathKey) => void controller.toggleSectionExpanded(parentPathKey),
    };

    const buildInst = () => buildTree(inst, { rootPath, hiddenFields: controller });
    let tree = buildInst();
    deepStrictEqual(
      tree.roots.map((r) => plainText(r.line.name)),
      ["FilledField"],
    );
    deepStrictEqual(
      tree.hiddenRoots.map((i) => plainText(i.line.name)),
      ["EmptyField"],
    );

    const headerCtx = makeContext(replica, editor, {
      target: buildPageHeaderTarget({
        node: inst,
        nodePath: rootPath,
        title: "Bug 1",
        offersChildInput: true,
        hiddenFields: hiddenFieldCommands,
      }),
    });

    // `Expand/Collapse hidden field section` is unavailable while `collapseHiddenFields` is false (default).
    strictEqual(executeRegistryCommand("field.toggleHiddenSection", headerCtx), false);

    // Enabling `collapseHiddenFields` enables `field.toggleHiddenSection`.
    ok(executeRegistryCommand("view.toggleCollapseHiddenFields", headerCtx));
    strictEqual(readUiPreferences().collapseHiddenFields, true);
    strictEqual(controller.isSectionExpanded(rootPathKey), false);
    ok(executeRegistryCommand("field.toggleHiddenSection", headerCtx));
    strictEqual(controller.isSectionExpanded(rootPathKey), true);

    // `Hide field` on visible tuple row `FilledField` hides it under `inst`.
    const rowCtx = makeContext(replica, editor, {
      target: rowTarget(inst, tree.roots[0], { rootPath, hiddenFields: hiddenFieldCommands }),
    });
    ok(executeRegistryCommand("field.hide", rowCtx));
    tree = buildInst();
    strictEqual(tree.roots.length, 0);
    strictEqual(tree.hiddenRoots.length, 2);

    // `Show all non-empty fields` reveals `FilledField` while keeping `EmptyField` hidden.
    ok(executeRegistryCommand("field.showNonEmpty", headerCtx));
    tree = buildInst();
    deepStrictEqual(
      tree.roots.map((r) => plainText(r.line.name)),
      ["FilledField"],
    );
    deepStrictEqual(
      tree.hiddenRoots.map((i) => plainText(i.line.name)),
      ["EmptyField"],
    );

    // `Show all fields` reveals both; `Hide all fields` hides both; `Reset hide field state` restores rule defaults.
    ok(executeRegistryCommand("field.showAll", headerCtx));
    strictEqual(buildInst().hiddenRoots.length, 0);
    ok(executeRegistryCommand("field.hideAll", headerCtx));
    strictEqual(buildInst().hiddenRoots.length, 2);
    ok(executeRegistryCommand("field.resetHideState", headerCtx));
    tree = buildInst();
    deepStrictEqual(
      tree.hiddenRoots.map((i) => plainText(i.line.name)),
      ["EmptyField"],
    );

    // #4b: Direct field on an untagged node is NOT eligible for `Hide field` (matches reference `BU`).
    const untagged = replica.execute(create, replica.system.home)!;
    const directLeaf = replica.execute(create, untagged)!;
    const directTuple = replica.execute(becomeTuple, { parent: untagged, node: directLeaf }, { name: "DirectA" }, "")!;
    const directDef = replica.readOutline(untagged).rows.find((r) => r.node === directTuple)!.definition!;
    ok(replica.execute(configureField, directDef, { hideField: "always" }));
    const directCtrl = new HiddenFieldsController();
    const untaggedPath = [replica.readStableId(untagged)];
    const untaggedTree1 = buildTree(untagged, {
      rootPath: untaggedPath,
      hiddenFields: directCtrl,
    });
    strictEqual(untaggedTree1.hiddenRoots.length, 1);
    ok(directCtrl.showField(pathKeyOf(untaggedPath), untaggedTree1.hiddenRoots[0]!.fieldKey));
    const untaggedTree2 = buildTree(untagged, {
      rootPath: untaggedPath,
      hiddenFields: directCtrl,
    });
    strictEqual(untaggedTree2.roots.length, 1);
    strictEqual(
      canHideFieldRow(
        directCtrl.getParentMeta(pathKeyOf(untaggedPath)),
        untaggedTree2.roots[0]!.key,
        untaggedTree2.roots[0]!.line,
      ),
      false,
    );
    const directHiddenCommands: HiddenFieldCommands = {
      hideField: (parentPathKey, fieldKey) => void directCtrl.hideField(parentPathKey, fieldKey),
      setHideFieldState: (_parent, parentPathKey, action) => void directCtrl.setHideFieldState(parentPathKey, action),
      getParentMeta: (parentPathKey) => directCtrl.getParentMeta(parentPathKey),
      findNearestHiddenSection: (path) => directCtrl.findNearestHiddenSection(path),
      isHiddenSectionExpanded: (parentPathKey) => directCtrl.isSectionExpanded(parentPathKey),
      toggleHiddenSectionExpanded: (parentPathKey) => void directCtrl.toggleSectionExpanded(parentPathKey),
    };
    const directRowCtx = makeContext(replica, editor, {
      target: rowTarget(untagged, untaggedTree2.roots[0], {
        rootPath: untaggedPath,
        hiddenFields: directHiddenCommands,
      }),
    });
    strictEqual(executeRegistryCommand("field.hide", directRowCtx), false);
  } finally {
    resetUiPreferences();
    close();
  }
});

test("non-outline rootTupleMode splits host own fields from view rows, and filter round-trips preserve manual direct-field reveals", () => {
  const replica = Workspace.create(1n, { name: "TableOwnFieldsAndFilterTest" });
  try {
    const host = replica.execute(create, replica.system.home)!;
    const leafA = replica.execute(create, host)!;
    const tupleA = replica.execute(becomeTuple, { parent: host, node: leafA }, { name: "FieldA" }, "")!;
    const defA = replica.readOutline(host).rows.find((r) => r.node === tupleA)!.definition!;
    ok(replica.execute(configureField, defA, { hideField: "always" }));

    const leafB = replica.execute(create, host)!;
    replica.execute(becomeTuple, { parent: host, node: leafB }, { name: "FieldB" }, "ValB");

    const itemC = replica.execute(create, host)!;
    replica.execute(editText, itemC, [{ insert: "RowItem" }]);

    const controller = new HiddenFieldsController();
    const hostPath = [replica.readStableId(host)];
    const hostPathKey = pathKeyOf(hostPath);

    // #1: Non-outline wrapper (`rootTupleMode: "only"`) surfaces hidden FieldA and visible FieldB;
    // collection body (`rootTupleMode: "exclude"`) renders only RowItem without clobbering `findNearestHiddenSection`.
    const ownFields = buildTestOutlineTree(replica, host, {
      rootPath: hostPath,
      hiddenFields: controller,
      rootTupleMode: "only",
    });
    const tableBody = buildTestOutlineTree(replica, host, {
      rootPath: hostPath,
      hiddenFields: controller,
      rootTupleMode: "exclude",
    });
    deepStrictEqual(
      ownFields.roots.map((r) => plainText(r.line.name)),
      ["FieldB"],
    );
    deepStrictEqual(
      ownFields.hiddenRoots.map((i) => plainText(i.line.name)),
      ["FieldA"],
    );
    deepStrictEqual(
      tableBody.roots.map((r) => plainText(r.line.name)),
      ["RowItem"],
    );
    strictEqual(tableBody.hiddenRoots.length, 0);
    strictEqual(controller.findNearestHiddenSection(hostPath), hostPathKey);

    // #3: Reveal direct FieldA (`always`), simulate a filter round-trip omitting FieldA, then restore all rows -> FieldA stays revealed!
    const fieldAKey = ownFields.hiddenRoots[0]!.fieldKey;
    ok(controller.showField(hostPathKey, fieldAKey));
    const allHostData = buildTestOutlineTree(replica, host, { rootPath: hostPath }).data;
    const hideMeta = allHostData.hideMetaByParentPath[hostPathKey]!;
    const filteredOnlyB = allHostData.roots.filter((row) => plainText(row.line.name) === "FieldB");
    controller.partitionRows(hostPath, filteredOnlyB, hideMeta);
    const restored = controller.partitionRows(hostPath, allHostData.roots, hideMeta);
    strictEqual(restored.hiddenItems.length, 0);
    deepStrictEqual(
      restored.visibleRows.map((r) => plainText(r.line.name)),
      ["FieldA", "FieldB", "RowItem"],
    );

    // #3b: Adding and then removing a supertag sharing FieldA's definition must keep FieldA's direct reveal intact.
    const phaseTag = replica.execute(createSupertag, "PhaseTag");
    const phaseTplLeaf = replica.execute(create, phaseTag)!;
    replica.execute(becomeTuple, { parent: phaseTag, node: phaseTplLeaf }, { id: storedNode(defA) }, "");
    ok(replica.execute(addTag, [host], phaseTag));
    buildTestOutlineTree(replica, host, { rootPath: hostPath, hiddenFields: controller });
    ok(replica.execute(removeTag, [host], phaseTag));
    const afterTagRoundTrip = buildTestOutlineTree(replica, host, { rootPath: hostPath, hiddenFields: controller });
    strictEqual(afterTagRoundTrip.hiddenRoots.length, 0);
    deepStrictEqual(
      afterTagRoundTrip.roots.map((r) => plainText(r.line.name)),
      ["FieldA", "FieldB", "RowItem"],
    );

    // Actually deleting FieldA from host prunes its tracked state cleanly.
    ok(replica.execute(deleteOccurrence, { parent: host, node: tupleA }));
    const afterDelete = buildTestOutlineTree(replica, host, { rootPath: hostPath, hiddenFields: controller });
    strictEqual(afterDelete.hiddenRoots.length, 0);
    strictEqual(controller.getHiddenKeys(hostPathKey).has(fieldAKey), false);
  } finally {
    replica.close();
  }
});

test("supertagConfigure discoverableFieldItems lists only Schema-published fields so Make discoverable feeds Insert existing field", () => {
  const replica = Workspace.create(1n, { name: "DiscoverableFieldsTest" });
  try {
    const tag = replica.execute(createSupertag, "Task");
    const leaf = replica.execute(create, tag)!;
    replica.execute(becomeTuple, { parent: tag, node: leaf }, { name: "Priority" }, "");
    const fieldDef = replica.readOutline(tag).rows[0]!.definition!;

    // Local private field is excluded until published to Schema
    deepStrictEqual(executeEditorQuery(replica, { kind: "supertagConfigure", node: tag }).discoverableFieldItems, []);

    ok(replica.execute(makeFieldDiscoverable, fieldDef));
    deepStrictEqual(
      executeEditorQuery(replica, { kind: "supertagConfigure", node: tag }).discoverableFieldItems.map(
        (item) => item.node,
      ),
      [fieldDef],
    );
  } finally {
    replica.close();
  }
});

test("canTriggerBecomeTuple allows empty ordinary leaves and blocks non-empty, table-cell, and tuple rows", () => {
  const replica = Workspace.create(1n, { name: "BecomeTupleGuardTest" });
  try {
    const emptyLeaf = replica.execute(create, replica.system.home)!;
    const namedLeaf = replica.execute(create, replica.system.home)!;
    replica.execute(editText, namedLeaf, [{ insert: "Named" }]);
    const tupleLeaf = replica.execute(create, replica.system.home)!;
    replica.execute(becomeTuple, { parent: replica.system.home, node: tupleLeaf }, { name: "Priority" }, "High");

    const tree = buildTestOutlineTree(replica, replica.system.home);
    const [emptyRow, namedRow, tupleRow] = tree.roots;
    ok(emptyRow !== undefined && namedRow !== undefined && tupleRow !== undefined);
    strictEqual(canTriggerBecomeTuple(emptyRow, false, false), true);
    strictEqual(canTriggerBecomeTuple(emptyRow, true, false), false);
    strictEqual(canTriggerBecomeTuple(emptyRow, false, true), false);
    strictEqual(canTriggerBecomeTuple(namedRow, false, false), false);
    strictEqual(canTriggerBecomeTuple(tupleRow, false, false), false);
    strictEqual(emptyRow.line.node, emptyLeaf);

    // Collapsed empty row with an empty child allows `>`; expanding it or naming its child blocks `>`.
    const parentWithEmpty = replica.execute(create, replica.system.home)!;
    const emptyChild = replica.execute(create, parentWithEmpty)!;
    const collapsedTree = buildTestOutlineTree(replica, replica.system.home);
    const collapsedRow = collapsedTree.roots.find((row) => row.line.node === parentWithEmpty)!;
    strictEqual(canTriggerBecomeTuple(collapsedRow, false, false), true);
    const expandedTree = buildTestOutlineTree(replica, replica.system.home, {
      expanded: new Map([[collapsedRow.pathKey, true]]),
    });
    const expandedRow = expandedTree.roots.find((row) => row.line.node === parentWithEmpty)!;
    strictEqual(canTriggerBecomeTuple(expandedRow, false, false), false);
    replica.execute(editText, emptyChild, [{ insert: "NonEmpty" }]);
    const namedChildTree = buildTestOutlineTree(replica, replica.system.home);
    const namedChildRow = namedChildTree.roots.find((row) => row.line.node === parentWithEmpty)!;
    strictEqual(canTriggerBecomeTuple(namedChildRow, false, false), false);

    // Template-projected empty child inside a projected section also satisfies `>` field creation guard.
    const tag = replica.execute(createSupertag, "Tpl");
    const tplSection = replica.execute(create, tag)!;
    replica.execute(editText, tplSection, [{ insert: "Section" }]);
    replica.execute(create, tplSection);
    const inst = replica.execute(create, replica.system.home)!;
    replica.execute(addTag, [inst], tag);
    const projectedSection = replica.readOutline(inst).rows[0]!.node;
    const sectionTree = buildTestOutlineTree(replica, projectedSection);
    ok(sectionTree.roots[0] !== undefined);
    strictEqual(canTriggerBecomeTuple(sectionTree.roots[0], false, false), true);

    // Draft placeholder guard matches reference `ALLOW_IF_GHOST_NODE` (allows outline & projected parents; blocks table/trash/search).
    const searchNode = replica.execute(create, replica.system.home)!;
    replica.execute(convertToSearch, { parent: replica.system.home, node: searchNode }, [], "Search");
    strictEqual(
      canTriggerDraftBecomeTuple(replica.readNodeHeader(replica.system.home), { inTable: false, isTrashRoot: false }),
      true,
    );
    strictEqual(
      canTriggerDraftBecomeTuple(replica.readNodeHeader(projectedSection), { inTable: false, isTrashRoot: false }),
      true,
    );
    strictEqual(
      canTriggerDraftBecomeTuple(replica.readNodeHeader(replica.system.home), { inTable: true, isTrashRoot: false }),
      false,
    );
    strictEqual(
      canTriggerDraftBecomeTuple(replica.readNodeHeader(replica.system.home), { inTable: false, isTrashRoot: true }),
      false,
    );
    strictEqual(
      canTriggerDraftBecomeTuple(replica.readNodeHeader(searchNode), { inTable: false, isTrashRoot: false }),
      false,
    );
    strictEqual(
      canTriggerDraftBecomeTuple(replica.readNodeHeader(replica.system.home), {
        inTable: false,
        isTrashRoot: false,
        hasCustomDraftFactory: true,
      }),
      false,
    );
  } finally {
    replica.close();
  }
});

test("field helpers read checkbox, date, http url values and format validation messages", () => {
  const { workspace: replica, editor, close } = createTestEditorWorkspace("FieldValueReadTest");
  try {
    const t = createTranslator("en");
    const host = replica.execute(create, replica.system.home)!;

    const cbLeaf = replica.execute(create, host)!;
    const cbTuple = replica.execute(becomeTuple, { parent: host, node: cbLeaf }, { name: "Approved" }, "")!;
    const cbDef = replica.readOutline(host).rows.find((row) => row.node === cbTuple)!.definition!;
    replica.execute(configureField, cbDef, { dataType: "checkbox" });
    strictEqual(isCheckboxTupleChecked(replica.readOutline(cbTuple), replica.system), false);
    ok(replica.execute(toggleCheckboxField, cbTuple));
    strictEqual(isCheckboxTupleChecked(replica.readOutline(cbTuple), replica.system), true);

    const dateLeaf = replica.execute(create, host)!;
    const dateTuple = replica.execute(becomeTuple, { parent: host, node: dateLeaf }, { name: "Due" }, "")!;
    const dateValue = replica.readOutline(dateTuple).rows[0]!.node;
    replica.execute(setDateValue, dateValue, "2026-12-15");
    strictEqual(extractTupleDateIso(replica.readOutline(dateTuple)), "2026-12-15");
    const dateRuns = replica.readNodeHeader(dateValue).name;
    strictEqual(plainText(dateRuns), "2026-12-15");
    strictEqual(runsTextLength(dateRuns), 1);
    deepStrictEqual(inlineDateItems(dateRuns), [{ offset: 0, date: "2026-12-15" }]);
    strictEqual(inlineDateDayIso("2026-12-15/2026-12-20"), "2026-12-15");
    strictEqual(inlineDateDayIso("2026-12-15T09:30"), "2026-12-15");
    strictEqual(inlineDateDayIso("not-a-date"), undefined);

    // Presentation breadcrumbs hide a field definition's anonymous wrapper tuple and prefix Supertags with #.
    const taskForCrumb = replica.execute(createSupertag, "Task");
    const optField = replica.execute(createOptionalField, taskForCrumb, "DueDate")!;
    const optPage = executeEditorQuery(replica, {
      kind: "outlinePage",
      root: optField.field,
      isSchemaRoot: false,
      isTrashRoot: false,
    });
    const crumbs = buildPageBreadcrumbs(
      replica.system,
      optPage.homeName,
      optField.field,
      optPage.rootHeader,
      optPage.ancestors,
      false,
      false,
      "en",
      t,
      () => {},
    );
    deepStrictEqual(
      crumbs.map((c) => c.label),
      ["FieldValueReadTest", "Schema", "#Task"],
    );

    // Option nodes under a field hide intermediate wrapper tuples and label the options container as non-clickable "Options".
    replica.execute(configureField, optField.field, { dataType: "options" });
    const todoOption = replica.execute(addFieldOption, optField.field, "Todo")!;
    const optionPage = executeEditorQuery(replica, {
      kind: "outlinePage",
      root: todoOption,
      isSchemaRoot: false,
      isTrashRoot: false,
    });
    const optionCrumbs = buildPageBreadcrumbs(
      replica.system,
      optionPage.homeName,
      todoOption,
      optionPage.rootHeader,
      optionPage.ancestors,
      false,
      false,
      "en",
      t,
      () => {},
    );
    deepStrictEqual(
      optionCrumbs.map((c) => c.label),
      ["FieldValueReadTest", "Schema", "#Task", "DueDate", "Options"],
    );
    strictEqual(optionCrumbs.at(-1)?.onSelect, undefined);
    ok(optionCrumbs.at(-2)?.onSelect !== undefined);

    // NodePickerItem preserves full node identity (Supertag chip, Field data-type/owner meta, and tagged Node).
    const supertagItem = buildNodePickerItem(buildPickerNodeData(replica, taskForCrumb), t);
    strictEqual(supertagItem.nodeVisual?.kind, "supertag");
    const fieldItem = buildNodePickerItem(buildPickerNodeData(replica, optField.field, { showFieldMeta: true }), t, {
      showFieldMeta: true,
    });
    strictEqual(fieldItem.nodeVisual?.kind, "field");
    strictEqual(fieldItem.nodeVisual.dataType, "options");
    ok(fieldItem.nodeVisual.meta?.includes("#Task"));
    const personTag = replica.execute(createSupertag, "Person");
    const alice = replica.execute(create, replica.system.home)!;
    replica.execute(editText, alice, [{ insert: "Alice" }]);
    replica.execute(addTag, [alice], personTag);
    const aliceItem = buildNodePickerItem(buildPickerNodeData(replica, alice), t);
    strictEqual(aliceItem.nodeVisual?.kind, "node");
    deepStrictEqual(
      aliceItem.nodeVisual.tags.map((tag) => tag.name),
      ["Person"],
    );
    strictEqual(matchesNodePickerQuery(aliceItem, "person"), true);
    strictEqual(matchesNodePickerQuery(aliceItem, "alice"), true);
    strictEqual(matchesNodePickerQuery(aliceItem, "unrelated"), false);

    // NodePicker reuses the unified text-search kernel for Chinese pinyin, acronyms, and diacritics.
    const zhNode = replica.execute(create, replica.system.home)!;
    replica.execute(editText, zhNode, [{ insert: "创建字段" }]);
    const zhItem = buildNodePickerItem(buildPickerNodeData(replica, zhNode), t);
    strictEqual(matchesNodePickerQuery(zhItem, "cjzd"), true);
    strictEqual(matchesNodePickerQuery(zhItem, "chuangjian"), true);

    const cafeNode = replica.execute(create, replica.system.home)!;
    replica.execute(editText, cafeNode, [{ insert: "Café noir" }]);
    const cafeItem = buildNodePickerItem(buildPickerNodeData(replica, cafeNode), t);
    strictEqual(matchesNodePickerQuery(cafeItem, "cafe"), true);
    strictEqual(matchesNodePickerQuery(cafeItem, "cn"), true);

    // Exact field option (`CF`) always outranks earlier acronym match (`Code Freeze`), while empty query keeps order.
    const codeFreeze = replica.execute(create, replica.system.home)!;
    replica.execute(editText, codeFreeze, [{ insert: "Code Freeze" }]);
    const exactCf = replica.execute(create, replica.system.home)!;
    replica.execute(editText, exactCf, [{ insert: "CF" }]);
    const optionItems = [
      buildNodePickerItem(buildPickerNodeData(replica, codeFreeze), t),
      buildNodePickerItem(buildPickerNodeData(replica, exactCf), t),
    ];
    deepStrictEqual(
      filterAndRankNodePickerItems(optionItems, "").map((item) => item.label),
      ["Code Freeze", "CF"],
    );
    deepStrictEqual(
      filterAndRankNodePickerItems(optionItems, "cf").map((item) => item.label),
      ["CF", "Code Freeze"],
    );

    strictEqual(defaultViewToolbarVisible(editor, host, replica.readNodeView(host)), false);
    strictEqual(viewToolbarCapabilities("outline").displayColumns, false);
    strictEqual(viewToolbarCapabilities("table").displayColumns, true);

    const urlLeaf = replica.execute(create, host)!;
    const urlTuple = replica.execute(
      becomeTuple,
      { parent: host, node: urlLeaf },
      { name: "Website" },
      "https://example.com/docs",
    )!;
    strictEqual(extractTupleHttpUrl(replica.readOutline(urlTuple)), "https://example.com/docs");

    strictEqual(formatValidationMessage({ severity: "warning", code: "required" }, t), "This field is required.");
    strictEqual(
      formatValidationMessage({ severity: "error", code: "below-min", min: 5 }, t),
      "Value must be at least 5.",
    );
  } finally {
    close();
  }
});

test("field and search Command Registry commands configure fields, toggle layout, and convert search nodes", async () => {
  const { workspace: replica, editor, buildTree, flush, close } = createTestEditorWorkspace("FieldSearchCmdTest");
  try {
    const taskTag = replica.execute(createSupertag, "Task");
    const host = replica.execute(create, replica.system.home)!;
    replica.execute(addTag, [host], taskTag);
    const leaf = replica.execute(create, host)!;
    const tuple = replica.execute(becomeTuple, { parent: host, node: leaf }, { name: "Owner" }, "Kei")!;
    const def = replica.readOutline(host).rows.find((row) => row.node === tuple)!.definition!;

    const tree = buildTree(host);
    const tupleRow = tree.roots.find((row) => row.line.node === tuple)!;

    const configured: NodeAddress[] = [];
    const tupleCtx = makeContext(replica, editor, {
      target: rowTarget(host, tupleRow),
      ui: {
        ...makeContext(replica, editor).ui,
        openConfigure: (node) => configured.push(node),
      },
    });

    const cmdIds = resolveCommandLineItems(tupleCtx, "").map((item) => item.id);
    ok(cmdIds.includes("field.configure"));
    ok(cmdIds.includes("field.toggleVertical"));
    ok(cmdIds.includes("field.makeDiscoverable"));
    ok(cmdIds.includes("debug.inspectNode"));
    ok(cmdIds.includes("debug.inspectField"));

    // Create field follows the reference system: available only on empty leaf ordinary rows, atomic in one Undo step.
    const nonEmptyCtx = makeContext(replica, editor, {
      target: rowTarget(
        replica.system.home,
        buildTree(replica.system.home).roots.find((row) => row.line.node === host),
      ),
    });
    strictEqual(
      resolveCommandLineItems(nonEmptyCtx, "create field").some((item) => item.id === "field.convertToField"),
      false,
    );

    const emptyForField = replica.execute(create, replica.system.home)!;
    const emptyRow = buildTree(replica.system.home).roots.find((row) => row.line.node === emptyForField)!;
    const emptyCtx = makeContext(replica, editor, {
      target: rowTarget(replica.system.home, emptyRow),
    });
    ok(resolveCommandLineItems(emptyCtx, "create field").some((item) => item.id === "field.convertToField"));
    const inTableCellCtx = makeContext(replica, editor, {
      target: rowTarget(replica.system.home, emptyRow, { inTableCell: true }),
    });
    strictEqual(
      resolveCommandLineItems(inTableCellCtx, "create field").some((item) => item.id === "field.convertToField"),
      false,
    );
    strictEqual(executeRegistryCommand("field.convertToField", inTableCellCtx), false);
    ok(executeRegistryCommand("field.convertToField", emptyCtx));
    await flush();
    strictEqual(replica.readNodeHeader(emptyForField).kind, "tuple");
    ok(replica.undo());
    strictEqual(replica.readNodeHeader(emptyForField).kind, undefined);

    ok(executeRegistryCommand("field.configure", tupleCtx));
    deepStrictEqual(configured, [def]);

    ok(executeRegistryCommand("field.toggleVertical", tupleCtx));
    await flush();
    strictEqual(replica.isTupleVertical(tuple), true);

    const searchLeaf = replica.execute(create, replica.system.home)!;
    replica.execute(editText, searchLeaf, [{ insert: "Open tasks" }]);
    const homeTree = buildTree(replica.system.home);
    const searchRow = homeTree.roots.find((row) => row.line.node === searchLeaf)!;
    const openedQueries: string[] = [];
    const expandedRows: string[] = [];

    const searchCtx = makeContext(replica, editor, {
      target: rowTarget(replica.system.home, searchRow, {
        onToggleExpand: (pathKey, open) => {
          if (open) {
            expandedRows.push(pathKey);
          }
        },
        onOpenQueryEditor: (pathKey) => openedQueries.push(pathKey),
      }),
    });
    ok(executeRegistryCommand("search.convertToSearch", searchCtx));
    await flush();
    strictEqual(replica.readNodeHeader(searchLeaf).kind, "search");
    deepStrictEqual(expandedRows, [searchRow.pathKey]);
    deepStrictEqual(openedQueries, [searchRow.pathKey]);

    const convertedTree = buildTree(replica.system.home);
    const convertedRow = convertedTree.roots.find((row) => row.line.node === searchLeaf)!;
    const convertPlainCtx = makeContext(replica, editor, {
      target: rowTarget(replica.system.home, convertedRow),
    });
    ok(executeRegistryCommand("search.convertToPlain", convertPlainCtx));
    await flush();
    strictEqual(replica.readNodeHeader(searchLeaf).kind, undefined);
    strictEqual(replica.execute(convertToSearch, { parent: replica.system.home, node: searchLeaf }, []), searchLeaf);
  } finally {
    close();
  }
});

test("inherited field rows expose read-only LineEditor attributes and block paste, while owned manual fields remain writable and search-hit field definitions stay read-only", () => {
  const replica = Workspace.create(1n);
  try {
    const tag = replica.execute(createSupertag, "Project");
    const tmplTuple = replica.execute(createTuple, tag, { name: "Stage" })!;
    const fieldDef = replica.readOutline(tag).rows.find((row) => row.node === tmplTuple)!.definition!;
    const inst = replica.execute(create, replica.system.home)!;
    replica.execute(editText, inst, [{ insert: "Alpha" }]);
    ok(replica.execute(addTag, [inst], tag));
    const manualTuple = replica.execute(createTuple, inst, { name: "Local" })!;

    const treeBefore = buildTestOutlineTree(replica, inst);
    const inheritedBefore = treeBefore.roots.find((row) => plainText(row.line.name) === "Stage")!;
    const manualRow = treeBefore.roots.find((row) => row.line.node === manualTuple)!;
    strictEqual(inheritedBefore.line.canEditName, false);
    strictEqual(manualRow.line.canEditName, true);

    const readOnlyAttrs = editorAttributes(
      "Node",
      { runs: inheritedBefore.line.name, writable: inheritedBefore.line.canEditName },
      false,
    );
    strictEqual(readOnlyAttrs.role, "textbox");
    strictEqual(readOnlyAttrs["aria-readonly"], "true");

    let prevented = false;
    let pasteRowCalled = false;
    const pasteProps: LineEditorProps = {
      runs: inheritedBefore.line.name,
      writable: false,
      onPasteRow: () => {
        pasteRowCalled = true;
      },
    };
    const fakeEvent = {
      preventDefault: () => {
        prevented = true;
      },
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? "Overwrite" : ""),
      },
    } as unknown as ClipboardEvent;
    strictEqual(handleLinePaste({} as never, fakeEvent, pasteProps), true);
    strictEqual(prevented, true);
    strictEqual(pasteRowCalled, false);

    // Fill a value on Alpha to materialize the inherited tuple; its label remains read-only.
    const valueRow = replica.readOutline(inheritedBefore.line.node).rows[0]!;
    ok(replica.execute(editLineText, valueRow, [{ insert: "Done" }]));
    const treeAfter = buildTestOutlineTree(replica, inst);
    const inheritedAfter = treeAfter.roots.find((row) => plainText(row.line.name) === "Stage")!;
    strictEqual(inheritedAfter.line.canEditName, false);

    // Live search returning a Schema-published field definition marks the search hit read-only.
    ok(replica.execute(makeFieldDiscoverable, fieldDef));
    const searchNode = replica.execute(create, replica.system.home)!;
    ok(
      replica.execute(
        convertToSearch,
        { parent: replica.system.home, node: searchNode },
        [{ type: "text", text: "Stage" }],
        "Find Stage",
      ),
    );
    const searchTree = buildTestOutlineTree(replica, searchNode, { useViewItems: true });
    const fieldHit = searchTree.roots.find((row) => row.line.node === storedNode(fieldDef));
    ok(fieldHit);
    strictEqual(fieldHit.line.canEditName, false);
  } finally {
    replica.close();
  }
});

test("read-only field label routes row deletion and undo shortcuts while blocking caret-local text edits", () => {
  const doc = lineDocument([{ text: "Stage" }]);
  const makeView = (pos: number): EditorView =>
    ({
      composing: false,
      state: EditorState.create({ schema: lineSchema, doc, selection: TextSelection.create(doc, pos) }),
      endOfTextblock: () => true,
    }) as unknown as EditorView;
  const makeKey = (init: Partial<KeyboardEvent>): KeyboardEvent =>
    ({
      key: "",
      code: "",
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      isComposing: false,
      keyCode: 0,
      preventDefault: () => {},
      ...init,
    }) as KeyboardEvent;
  const ime: CompositionState = { phase: "idle", baseline: null, timer: undefined };
  const callbacks = { editorId: Symbol("test"), flushComposition: () => {}, dismissSelectionToolbar: () => {} };
  const dispatcher = new KeymapDispatcher(DEFAULT_DESKTOP_KEYMAP);
  const scopeRegistry = new FocusScopeRegistry<KeyDispatchScopeData>();
  const vimHost = new DesktopVimHost({ enabled: false, onFocusRegion: () => false });
  const platform = process.platform === "darwin" ? "mac" : "other";
  const runLineKey = (view: EditorView, event: KeyboardEvent, props: LineEditorProps): boolean =>
    dispatchDesktopKeyDown(event, {
      dispatcher,
      platform,
      vimHost,
      scopeRegistry,
      overlayOpen: false,
      inNativeInput: false,
      closing: false,
      hasActiveWorkspace: true,
      regionScope: { id: "pane", data: { getKeyContext: () => ({ focusRegion: "main" }) } },
      activeTarget: createLineEditorFocusTarget(view, ime, callbacks, () => ({ props })),
      dispatchGlobalCommand: () => false,
    }) === "handled";

  const dispatched: LineAction[] = [];
  const baseProps: LineEditorProps = {
    runs: [{ text: "Stage" }],
    writable: false,
    act: (action) => {
      dispatched.push(action);
      return true;
    },
  };

  // Ctrl+Shift+Backspace (delete item) and Ctrl+Z (undo) still route on a read-only label.
  const mod = process.platform === "darwin" ? { metaKey: true } : { ctrlKey: true };
  strictEqual(
    runLineKey(makeView(3), makeKey({ key: "Backspace", code: "Backspace", ...mod, shiftKey: true }), baseProps),
    true,
  );
  strictEqual(runLineKey(makeView(3), makeKey({ key: "z", code: "KeyZ", ...mod }), baseProps), true);

  // With row selection active, Backspace and Delete route to selection deletion.
  const selectedProps: LineEditorProps = { ...baseProps, hasRowSelection: true };
  strictEqual(runLineKey(makeView(3), makeKey({ key: "Backspace", code: "Backspace" }), selectedProps), true);
  strictEqual(runLineKey(makeView(3), makeKey({ key: "Delete", code: "Delete" }), selectedProps), true);
  deepStrictEqual(dispatched, ["outline.deleteNode", "outline.undo", "outline.backspaceStart", "outline.deleteEnd"]);

  // Without row selection, caret-local Backspace at start, Delete at end, and Enter are blocked without dispatching.
  dispatched.length = 0;
  strictEqual(runLineKey(makeView(1), makeKey({ key: "Backspace", code: "Backspace" }), baseProps), true);
  strictEqual(runLineKey(makeView(doc.content.size - 1), makeKey({ key: "Delete", code: "Delete" }), baseProps), true);
  strictEqual(runLineKey(makeView(3), makeKey({ key: "Enter", code: "Enter" }), baseProps), true);
  deepStrictEqual(dispatched, []);
});
