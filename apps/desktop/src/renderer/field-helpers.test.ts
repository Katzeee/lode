// Purpose: Guards DOM-free field UI helpers, horizontal/vertical tuple tree projection, hidden-field partitioning, `>` shortcut guards, and field/search Command Registry routing.

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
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
  editText,
  makeFieldDiscoverable,
  setDateValue,
  setTupleVertical,
  toggleCheckboxField,
  type NodeAddress,
} from "@lode/core";
import { createTranslator } from "../i18n/index.ts";
import { createPinFor } from "./commands/pin.ts";
import { executeRegistryCommand, resolveCommandLineItems } from "./commands/registry.ts";
import type { CommandContext } from "./commands/types.ts";
import {
  canTriggerBecomeTuple,
  extractTupleDateIso,
  extractTupleHttpUrl,
  formatValidationMessage,
  isCheckboxTupleChecked,
  partitionHiddenFields,
  tupleHasNonEmptyValue,
} from "./field-helpers.ts";
import { inlineDateDayIso, inlineDateItems } from "./line-document.ts";
import { buildNodePickerItem, matchesNodePickerQuery } from "./node-picker-data.ts";
import { collectDiscoverableFields, viewToolbarCapabilities } from "./node-view-helpers.ts";
import { buildPageBreadcrumbs } from "./page-breadcrumbs.ts";
import { defaultViewToolbarVisible } from "./view-toolbar-controller.ts";
import { buildOutlineTree, plainText, runsTextLength } from "./workspace-helpers.ts";

function makeContext(replica: Workspace, overrides: Partial<CommandContext> = {}): CommandContext {
  return {
    replica,
    closing: false,
    target: { kind: "global" },
    pinFor: createPinFor(replica),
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
      openAddTag: () => {},
      openAlias: () => {},
      openCreateSupertag: () => {},
      copyReference: () => {},
      history: () => {},
    },
    t: createTranslator("en"),
    ...overrides,
  };
}

test("horizontal tuples stay unexpanded in buildOutlineTree while vertical tuples expose children", () => {
  const replica = Workspace.create(1n, { name: "TupleTreeTest" });
  try {
    const parent = replica.execute(create, replica.system.home)!;
    replica.execute(editText, parent, [{ insert: "Project" }]);
    const leaf = replica.execute(create, parent)!;
    const tuple = replica.execute(becomeTuple, { parent, node: leaf }, { name: "Status" }, "Active")!;

    const horizontal = buildOutlineTree(replica, parent, new Map());
    strictEqual(horizontal.roots.length, 1);
    strictEqual(horizontal.roots[0]!.canExpand, false);
    strictEqual(horizontal.roots[0]!.expanded, false);
    strictEqual(horizontal.roots[0]!.children.length, 0);

    ok(replica.execute(setTupleVertical, tuple, true));
    const vertical = buildOutlineTree(replica, parent, new Map());
    strictEqual(vertical.roots[0]!.canExpand, true);
    strictEqual(vertical.roots[0]!.expanded, true);
    strictEqual(vertical.roots[0]!.children.length, 1);
  } finally {
    replica.close();
  }
});

test("partitionHiddenFields hides configured fields on instances, honors per-pathKey reveal, and never hides in templates", () => {
  const replica = Workspace.create(1n, { name: "HiddenFieldsTest" });
  try {
    const host = replica.execute(create, replica.system.home)!;
    const leaf = replica.execute(create, host)!;
    const tuple = replica.execute(becomeTuple, { parent: host, node: leaf }, { name: "Notes" }, "")!;
    const def = replica.readOutline(host).rows[0]!.definition!;
    ok(replica.execute(configureField, def, { hideField: "when-empty" }));
    strictEqual(tupleHasNonEmptyValue(replica, tuple), false);

    const tree = buildOutlineTree(replica, host, new Map());
    const initial = partitionHiddenFields(replica, tree.roots, false, new Set());
    strictEqual(initial.visible.length, 0);
    strictEqual(initial.hidden.length, 1);
    strictEqual(initial.hidden[0]!.line.node, tuple);

    const revealed = partitionHiddenFields(replica, tree.roots, false, new Set([tree.roots[0]!.pathKey]));
    strictEqual(revealed.visible.length, 1);
    strictEqual(revealed.hidden.length, 0);

    const inTemplate = partitionHiddenFields(replica, tree.roots, true, new Set());
    strictEqual(inTemplate.visible.length, 1);
    strictEqual(inTemplate.hidden.length, 0);

    // Populated value flips tupleHasNonEmptyValue to true
    const valueNode = replica.readOutline(tuple).rows[0]!.node;
    replica.execute(editText, valueNode, [{ insert: "Details" }]);
    strictEqual(tupleHasNonEmptyValue(replica, tuple), true);
  } finally {
    replica.close();
  }
});

test("collectDiscoverableFields lists only Schema-published fields so Make discoverable feeds Insert existing field", () => {
  const replica = Workspace.create(1n, { name: "DiscoverableFieldsTest" });
  try {
    const tag = replica.execute(createSupertag, "Task");
    const leaf = replica.execute(create, tag)!;
    replica.execute(becomeTuple, { parent: tag, node: leaf }, { name: "Priority" }, "");
    const fieldDef = replica.readOutline(tag).rows[0]!.definition!;

    // Local private field is excluded until published to Schema
    deepStrictEqual(collectDiscoverableFields(replica), []);

    ok(replica.execute(makeFieldDiscoverable, fieldDef));
    deepStrictEqual(collectDiscoverableFields(replica), [fieldDef]);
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

    const tree = buildOutlineTree(replica, replica.system.home, new Map());
    const [emptyRow, namedRow, tupleRow] = tree.roots;
    ok(emptyRow !== undefined && namedRow !== undefined && tupleRow !== undefined);
    strictEqual(canTriggerBecomeTuple(emptyRow, false, false), true);
    strictEqual(canTriggerBecomeTuple(emptyRow, true, false), false);
    strictEqual(canTriggerBecomeTuple(emptyRow, false, true), false);
    strictEqual(canTriggerBecomeTuple(namedRow, false, false), false);
    strictEqual(canTriggerBecomeTuple(tupleRow, false, false), false);
    strictEqual(emptyRow.line.node, emptyLeaf);
  } finally {
    replica.close();
  }
});

test("field helpers read checkbox, date, http url values and format validation messages", () => {
  const replica = Workspace.create(1n, { name: "FieldValueReadTest" });
  try {
    const t = createTranslator("en");
    const host = replica.execute(create, replica.system.home)!;

    const cbLeaf = replica.execute(create, host)!;
    const cbTuple = replica.execute(becomeTuple, { parent: host, node: cbLeaf }, { name: "Approved" }, "")!;
    const cbDef = replica.readOutline(host).rows.find((row) => row.node === cbTuple)!.definition!;
    replica.execute(configureField, cbDef, { dataType: "checkbox" });
    strictEqual(isCheckboxTupleChecked(replica, cbTuple), false);
    ok(replica.execute(toggleCheckboxField, cbTuple));
    strictEqual(isCheckboxTupleChecked(replica, cbTuple), true);

    const dateLeaf = replica.execute(create, host)!;
    const dateTuple = replica.execute(becomeTuple, { parent: host, node: dateLeaf }, { name: "Due" }, "")!;
    const dateValue = replica.readOutline(dateTuple).rows[0]!.node;
    replica.execute(setDateValue, dateValue, "2026-12-15");
    strictEqual(extractTupleDateIso(replica, dateTuple), "2026-12-15");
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
    const crumbs = buildPageBreadcrumbs(
      replica,
      optField.field,
      replica.readNodeHeader(optField.field),
      [...replica.readAncestors(optField.field)].reverse(),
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
    const optionCrumbs = buildPageBreadcrumbs(
      replica,
      todoOption,
      replica.readNodeHeader(todoOption),
      [...replica.readAncestors(todoOption)].reverse(),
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
    const supertagItem = buildNodePickerItem(replica, taskForCrumb, t);
    strictEqual(supertagItem.nodeVisual?.kind, "supertag");
    const fieldItem = buildNodePickerItem(replica, optField.field, t, { showFieldMeta: true });
    strictEqual(fieldItem.nodeVisual?.kind, "field");
    strictEqual(fieldItem.nodeVisual.dataType, "options");
    ok(fieldItem.nodeVisual.meta?.includes("#Task"));
    const personTag = replica.execute(createSupertag, "Person");
    const alice = replica.execute(create, replica.system.home)!;
    replica.execute(editText, alice, [{ insert: "Alice" }]);
    replica.execute(addTag, [alice], personTag);
    const aliceItem = buildNodePickerItem(replica, alice, t);
    strictEqual(aliceItem.nodeVisual?.kind, "node");
    deepStrictEqual(
      aliceItem.nodeVisual.tags.map((tag) => tag.name),
      ["Person"],
    );
    strictEqual(matchesNodePickerQuery(aliceItem, "person"), true);
    strictEqual(matchesNodePickerQuery(aliceItem, "alice"), true);
    strictEqual(matchesNodePickerQuery(aliceItem, "unrelated"), false);

    strictEqual(defaultViewToolbarVisible(replica, host, replica.readNodeView(host)), false);
    strictEqual(viewToolbarCapabilities("outline").displayColumns, false);
    strictEqual(viewToolbarCapabilities("table").displayColumns, true);

    const urlLeaf = replica.execute(create, host)!;
    const urlTuple = replica.execute(
      becomeTuple,
      { parent: host, node: urlLeaf },
      { name: "Website" },
      "https://example.com/docs",
    )!;
    strictEqual(extractTupleHttpUrl(replica, urlTuple), "https://example.com/docs");

    strictEqual(formatValidationMessage({ severity: "warning", code: "required" }, t), "This field is required.");
    strictEqual(
      formatValidationMessage({ severity: "error", code: "below-min", min: 5 }, t),
      "Value must be at least 5.",
    );
  } finally {
    replica.close();
  }
});

test("field and search Command Registry commands configure fields, toggle layout, and convert search nodes", () => {
  const replica = Workspace.create(1n, { name: "FieldSearchCmdTest" });
  try {
    const taskTag = replica.execute(createSupertag, "Task");
    const host = replica.execute(create, replica.system.home)!;
    replica.execute(addTag, [host], taskTag);
    const leaf = replica.execute(create, host)!;
    const tuple = replica.execute(becomeTuple, { parent: host, node: leaf }, { name: "Owner" }, "Kei")!;
    const def = replica.readOutline(host).rows.find((row) => row.node === tuple)!.definition!;

    const tree = buildOutlineTree(replica, host, new Map());
    const tupleRow = tree.roots.find((row) => row.line.node === tuple)!;

    const configured: NodeAddress[] = [];
    const tupleCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: host,
        focusedRow: tupleRow,
        selectedRows: [],
        isTrashRoot: false,
      },
      ui: {
        ...makeContext(replica).ui,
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
    const nonEmptyCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: buildOutlineTree(replica, replica.system.home, new Map()).roots.find(
          (row) => row.line.node === host,
        ),
        selectedRows: [],
        isTrashRoot: false,
      },
    });
    strictEqual(
      resolveCommandLineItems(nonEmptyCtx, "create field").some((item) => item.id === "field.convertToField"),
      false,
    );

    const emptyForField = replica.execute(create, replica.system.home)!;
    const emptyRow = buildOutlineTree(replica, replica.system.home, new Map()).roots.find(
      (row) => row.line.node === emptyForField,
    )!;
    const emptyCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: emptyRow,
        selectedRows: [],
        isTrashRoot: false,
      },
    });
    ok(resolveCommandLineItems(emptyCtx, "create field").some((item) => item.id === "field.convertToField"));
    const inTableCellCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: emptyRow,
        selectedRows: [],
        isTrashRoot: false,
        inTableCell: true,
      },
    });
    strictEqual(
      resolveCommandLineItems(inTableCellCtx, "create field").some((item) => item.id === "field.convertToField"),
      false,
    );
    strictEqual(executeRegistryCommand("field.convertToField", inTableCellCtx), false);
    ok(executeRegistryCommand("field.convertToField", emptyCtx));
    strictEqual(replica.readNodeHeader(emptyForField).kind, "tuple");
    ok(replica.undo());
    strictEqual(replica.readNodeHeader(emptyForField).kind, undefined);

    ok(executeRegistryCommand("field.configure", tupleCtx));
    deepStrictEqual(configured, [def]);

    ok(executeRegistryCommand("field.toggleVertical", tupleCtx));
    strictEqual(replica.isTupleVertical(tuple), true);

    const searchLeaf = replica.execute(create, replica.system.home)!;
    replica.execute(editText, searchLeaf, [{ insert: "Open tasks" }]);
    const homeTree = buildOutlineTree(replica, replica.system.home, new Map());
    const searchRow = homeTree.roots.find((row) => row.line.node === searchLeaf)!;
    const openedQueries: string[] = [];
    const expandedRows: string[] = [];

    const searchCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: searchRow,
        selectedRows: [],
        isTrashRoot: false,
        onToggleExpand: (pathKey, open) => {
          if (open) {
            expandedRows.push(pathKey);
          }
        },
        onOpenQueryEditor: (pathKey) => openedQueries.push(pathKey),
      },
    });
    ok(executeRegistryCommand("search.convertToSearch", searchCtx));
    strictEqual(replica.readNodeHeader(searchLeaf).kind, "search");
    deepStrictEqual(expandedRows, [searchRow.pathKey]);
    deepStrictEqual(openedQueries, [searchRow.pathKey]);

    const convertedTree = buildOutlineTree(replica, replica.system.home, new Map());
    const convertedRow = convertedTree.roots.find((row) => row.line.node === searchLeaf)!;
    const convertPlainCtx = makeContext(replica, {
      target: {
        kind: "outline-rows",
        root: replica.system.home,
        focusedRow: convertedRow,
        selectedRows: [],
        isTrashRoot: false,
      },
    });
    ok(executeRegistryCommand("search.convertToPlain", convertPlainCtx));
    strictEqual(replica.readNodeHeader(searchLeaf).kind, undefined);
    strictEqual(replica.execute(convertToSearch, { parent: replica.system.home, node: searchLeaf }, []), searchLeaf);
  } finally {
    replica.close();
  }
});
