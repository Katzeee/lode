// Purpose: Guards occurrence-path selection stepping, top-level filtering, sibling-first select-all, and drag intersection.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  addTag,
  convertToSearch,
  create,
  createSupertag,
  deleteOccurrence,
  deleteOccurrences,
  editText,
  insertReference,
  moveOccurrencesUp,
  outdentOccurrences,
  setViewType,
  type MovedOccurrence,
} from "@lode/core";
import {
  EMPTY_SELECTION,
  distinctRowNodes,
  intersectingRowPathKeys,
  isRowEffectivelySelected,
  pruneSelection,
  remapMovedSelectionPaths,
  resolveSelectedRows,
  resolveTopLevelRows,
  selectAllVisibleRows,
  selectionPaths,
  selectPathRange,
  selectSinglePath,
  setContextAnchor,
  shouldClearSelectionOnFocusTarget,
  stepShiftSelection,
  toggleSelectedPath,
} from "./outline-selection.ts";
import { isInteractiveControlTarget } from "./use-desktop-key-dispatcher.ts";
import { LOCAL_VIEW_ACCOUNT } from "./node-view-helpers.ts";
import { buildTestOutlineTree } from "./test-editor-transport.ts";

const enrichMoved = (workspace: Workspace, moved: readonly MovedOccurrence[]) =>
  moved.map((entry) => ({
    ...entry,
    toNodeKey: workspace.readStableId(entry.to.node),
    toParentKey: workspace.readStableId(entry.to.parent),
  }));

test("occurrence-path selection distinguishes duplicate occurrences and filters descendants from top-level rows", () => {
  const workspace = Workspace.create(1n, { name: "Selection" });
  try {
    const parent = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, parent, [{ insert: "Parent" }]);
    const child = workspace.execute(create, parent)!;
    workspace.execute(editText, child, [{ insert: "Child" }]);
    const sibling = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, sibling, [{ insert: "Sibling" }]);
    // Reference `child` directly under home too so `child` appears at two occurrence paths.
    workspace.execute(
      insertReference,
      { workspace: workspace.id, node: child },
      { kind: "insert", parent: workspace.system.home },
    );

    const expanded = new Map([[`${workspace.system.home}/${parent}`, true]]);
    const { visible } = buildTestOutlineTree(workspace, workspace.system.home, { expanded });
    strictEqual(visible.length, 4);
    const [rowParent, rowChild, rowSibling, rowChildRef] = visible;
    strictEqual(rowChild!.key, rowChildRef!.key);
    strictEqual(rowChild!.pathKey === rowChildRef!.pathKey, false);

    // Selecting parent + child + childRef keeps all 3 in resolveSelectedRows, and [parent, childRef] in resolveTopLevelRows.
    let sel = selectSinglePath(rowParent!.pathKey);
    sel = toggleSelectedPath(sel, rowChild!.pathKey);
    sel = toggleSelectedPath(sel, rowChildRef!.pathKey);
    deepStrictEqual(
      resolveSelectedRows(sel, visible).map((r) => r.pathKey),
      [rowParent!.pathKey, rowChild!.pathKey, rowChildRef!.pathKey],
    );
    deepStrictEqual(
      resolveTopLevelRows(sel, visible).map((r) => r.pathKey),
      [rowParent!.pathKey, rowChildRef!.pathKey],
    );
    strictEqual(isRowEffectivelySelected(sel, rowChild!.pathKey), true);
    strictEqual(isRowEffectivelySelected(sel, rowSibling!.pathKey), false);

    // Remapping after moving only `rowChildRef` keeps ONLY the reference path selected, never widening to `rowChild` original.
    const refOnlySel = selectSinglePath(rowChildRef!.pathKey);
    const remappedRefMove = remapMovedSelectionPaths(
      refOnlySel,
      [rowChildRef!],
      enrichMoved(workspace, [
        {
          from: { parent: workspace.system.home, node: child },
          to: { parent: workspace.system.home, node: child },
          effect: "moved",
        },
      ]),
      "move",
    );
    deepStrictEqual(remappedRefMove, [rowChildRef!.pathKey]);
    strictEqual(remappedRefMove.includes(rowChild!.pathKey), false);

    // Remapping after indenting `rowChildRef` under `sibling` updates the exact path to `home/sibling/child`.
    const remappedRefIndent = remapMovedSelectionPaths(
      refOnlySel,
      [rowChildRef!],
      enrichMoved(workspace, [
        { from: { parent: workspace.system.home, node: child }, to: { parent: sibling, node: child }, effect: "moved" },
      ]),
      "indent",
    );
    deepStrictEqual(remappedRefIndent, [`${workspace.system.home}/${sibling}/${child}`]);

    // effect: "referenced" (e.g. live-search outdent) keeps selection on the original row path rather than jumping to the new reference.
    const remappedReferenced = remapMovedSelectionPaths(
      selectSinglePath(rowChild!.pathKey),
      [rowChild!],
      enrichMoved(workspace, [
        { from: { parent, node: child }, to: { parent: workspace.system.home, node: child }, effect: "referenced" },
      ]),
      "outdent",
    );
    deepStrictEqual(remappedReferenced, [rowChild!.pathKey]);

    // Selecting both child occurrences deduplicates to one node address for node-level commands.
    const bothChild = toggleSelectedPath(selectSinglePath(rowChild!.pathKey), rowChildRef!.pathKey);
    strictEqual(distinctRowNodes(resolveTopLevelRows(bothChild, visible)).length, 1);

    // Shift+Down matches reference `nC`: first press selects the current row only, subsequent presses extend/shrink range.
    let stepped = stepShiftSelection(EMPTY_SELECTION, visible, rowParent!.pathKey, "down");
    deepStrictEqual([...selectionPaths(stepped)], [rowParent!.pathKey]);
    stepped = stepShiftSelection(stepped, visible, rowParent!.pathKey, "down");
    deepStrictEqual([...selectionPaths(stepped)], [rowParent!.pathKey, rowChild!.pathKey]);
    stepped = stepShiftSelection(stepped, visible, rowParent!.pathKey, "down");
    deepStrictEqual([...selectionPaths(stepped)], [rowParent!.pathKey, rowChild!.pathKey, rowSibling!.pathKey]);
    stepped = stepShiftSelection(stepped, visible, rowParent!.pathKey, "up");
    deepStrictEqual([...selectionPaths(stepped)], [rowParent!.pathKey, rowChild!.pathKey]);

    // Context menu anchor is orthogonal to batch selection and never widens or clears selected rows.
    const anchored = setContextAnchor(stepped, rowSibling!.pathKey);
    strictEqual(anchored.contextAnchor, rowSibling!.pathKey);
    deepStrictEqual([...selectionPaths(anchored)], [rowParent!.pathKey, rowChild!.pathKey]);

    // Select-all selects siblings first, then all visible rows on second press.
    const firstAll = selectAllVisibleRows(EMPTY_SELECTION, visible, rowSibling!.pathKey);
    deepStrictEqual([...selectionPaths(firstAll)], [rowParent!.pathKey, rowSibling!.pathKey, rowChildRef!.pathKey]);
    const secondAll = selectAllVisibleRows(firstAll, visible, rowSibling!.pathKey);
    strictEqual(selectionPaths(secondAll).size, 4);

    // Range & prune & drag intersection helpers.
    const ranged = selectPathRange(visible, rowSibling!.pathKey, rowParent!.pathKey);
    strictEqual(ranged.selection.kind, "items");
    strictEqual(ranged.selection.direction, "backward");
    strictEqual(selectionPaths(ranged).size, 3);
    const pruned = pruneSelection(ranged, [rowParent!, rowSibling!]);
    deepStrictEqual([...selectionPaths(pruned)], [rowParent!.pathKey, rowSibling!.pathKey]);

    deepStrictEqual(
      intersectingRowPathKeys(
        [
          { pathKey: "a", top: 0, bottom: 20 },
          { pathKey: "b", top: 24, bottom: 44 },
          { pathKey: "c", top: 48, bottom: 68 },
        ],
        15,
        30,
      ),
      ["a", "b"],
    );
  } finally {
    workspace.close();
  }
});

test("materialization-invariant copyId pathKey keeps selection and expandedOverrides valid across projected moves and view switches, and nested searches stay collapsed by default", () => {
  const workspace = Workspace.create(1n, { name: "MaterializedPathAndSearchPerf" });
  try {
    // 1. Projected parent R with children A, B: moving B up materializes R & B while pathKey stays identical.
    const tag = workspace.execute(createSupertag, "Template");
    const tmplR = workspace.execute(create, tag)!;
    workspace.execute(editText, tmplR, [{ insert: "Section" }]);
    const tmplA = workspace.execute(create, tmplR)!;
    workspace.execute(editText, tmplA, [{ insert: "First" }]);
    const tmplB = workspace.execute(create, tmplR)!;
    workspace.execute(editText, tmplB, [{ insert: "Second" }]);
    const tmplLeaf = workspace.execute(create, tag)!;
    workspace.execute(editText, tmplLeaf, [{ insert: "Leaf" }]);

    const inst = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, inst, [{ insert: "Instance" }]);
    workspace.execute(addTag, [inst], tag);

    const beforeTree = buildTestOutlineTree(workspace, inst);
    const rowR = beforeTree.roots.find((row) => row.line.name[0]?.text === "Section")!;
    const expandedSection = new Map([[rowR.pathKey, true]]);
    const rowB = buildTestOutlineTree(workspace, inst, { expanded: expandedSection }).visible.find(
      (row) => row.line.name[0]?.text === "Second",
    )!;
    const rowLeaf = beforeTree.visible.find((row) => row.line.name[0]?.text === "Leaf")!;

    const moved = workspace.execute(moveOccurrencesUp, [rowB.line]);
    const remapped = remapMovedSelectionPaths(
      selectSinglePath(rowB.pathKey),
      [rowB],
      enrichMoved(workspace, moved),
      "move",
    );
    const afterMoveTree = buildTestOutlineTree(workspace, inst, { expanded: expandedSection });
    const rowBAfter = afterMoveTree.visible.find((row) => row.line.name[0]?.text === "Second")!;
    deepStrictEqual(remapped, [rowBAfter.pathKey]);

    // 2. Switching a projected leaf to Table while recording expansion under its pre-materialization pathKey keeps it expanded after materialization,
    //    BOTH on 1st generation AND on 2nd generation (after deleting the 1st copy so Core allocates `~(I,L)#1`).
    const expandedOverrides = new Map<string, boolean>([[rowLeaf.pathKey, true]]);
    workspace.execute(setViewType, rowLeaf.line.node, "table", LOCAL_VIEW_ACCOUNT);
    const afterTableTree = buildTestOutlineTree(workspace, inst, { expanded: expandedOverrides });
    const rowLeafAfter = afterTableTree.visible.find((row) => row.line.name[0]?.text === "Leaf")!;
    strictEqual(rowLeafAfter.pathKey, rowLeaf.pathKey);
    strictEqual(rowLeafAfter.expanded, true);
    strictEqual(rowLeafAfter.viewItems?.view.config.viewType, "table");

    // Delete 1st-generation copy so template re-projects -> 2nd generation gets `#1` before AND after materialization!
    workspace.execute(deleteOccurrence, rowLeafAfter.line);
    const reprojectedTree = buildTestOutlineTree(workspace, inst);
    const rowLeafGen2 = reprojectedTree.visible.find((row) => row.line.name[0]?.text === "Leaf")!;
    strictEqual(rowLeafGen2.pathKey.endsWith("#1"), true);
    const expandedGen2 = new Map<string, boolean>([[rowLeafGen2.pathKey, true]]);
    workspace.execute(setViewType, rowLeafGen2.line.node, "table", LOCAL_VIEW_ACCOUNT);
    const afterGen2Table = buildTestOutlineTree(workspace, inst, { expanded: expandedGen2 });
    const rowLeafGen2After = afterGen2Table.visible.find((row) => row.line.name[0]?.text === "Leaf")!;
    strictEqual(rowLeafGen2After.pathKey, rowLeafGen2.pathKey);
    strictEqual(rowLeafGen2After.expanded, true);
    strictEqual(rowLeafGen2After.viewItems?.view.config.viewType, "table");

    // 3. Dual-grandparent outdent: G1 has P/X, G2 references both P and X directly. Selecting G1/P/X and G2/P/X and outdenting
    //    must remap ONLY to G1/X (never selecting unselected G2/X), so a subsequent delete preserves G2/X.
    const g1 = workspace.execute(create, workspace.system.home)!;
    const g2 = workspace.execute(create, workspace.system.home)!;
    const p = workspace.execute(create, g1)!;
    const x = workspace.execute(create, p)!;
    workspace.execute(editText, x, [{ insert: "TargetX" }]);
    workspace.execute(insertReference, { workspace: workspace.id, node: p }, { kind: "insert", parent: g2 });
    workspace.execute(insertReference, { workspace: workspace.id, node: x }, { kind: "insert", parent: g2 });

    const { home } = workspace.system;
    const expandedBranches = new Map([
      [`${home}/${g1}`, true],
      [`${home}/${g1}/${p}`, true],
      [`${home}/${g2}`, true],
      [`${home}/${g2}/${p}`, true],
    ]);
    const dualBefore = buildTestOutlineTree(workspace, home, { expanded: expandedBranches });
    const g1PX = dualBefore.visible.find((r) => r.pathKey === `${workspace.system.home}/${g1}/${p}/${x}`)!;
    const g2PX = dualBefore.visible.find((r) => r.pathKey === `${workspace.system.home}/${g2}/${p}/${x}`)!;
    const g2DirectXPath = `${workspace.system.home}/${g2}/${x}`;
    const dualSel = toggleSelectedPath(selectSinglePath(g1PX.pathKey), g2PX.pathKey);
    const dualMoved = workspace.execute(outdentOccurrences, [
      { at: g1PX.line, grandparent: g1 },
      { at: g2PX.line, grandparent: g2 },
    ]);
    const dualRemapped = remapMovedSelectionPaths(dualSel, [g1PX, g2PX], enrichMoved(workspace, dualMoved), "outdent");
    deepStrictEqual(dualRemapped, [`${workspace.system.home}/${g1}/${x}`]);
    strictEqual(dualRemapped.includes(g2DirectXPath), false);

    // Deleting the remapped selection deletes ONLY G1/X; unselected direct reference G2/X remains listed under G2.
    const dualAfterOutdent = buildTestOutlineTree(workspace, home, { expanded: expandedBranches });
    const remappedRows = dualAfterOutdent.visible.filter((r) => dualRemapped.includes(r.pathKey));
    workspace.execute(
      deleteOccurrences,
      remappedRows.map((r) => r.line),
    );
    deepStrictEqual(
      workspace.readOutline(g2).rows.map((r) => r.node),
      [p, x],
    );

    // 4. 5 mutually-matching sibling live searches under a clean folder stay collapsed by default (5 rows, not 1,305).
    const folder = workspace.execute(create, workspace.system.home)!;
    workspace.execute(editText, folder, [{ insert: "Searches" }]);
    for (let i = 1; i <= 5; i++) {
      const s = workspace.execute(create, folder)!;
      workspace.execute(editText, s, [{ insert: `S${String(i)}` }]);
      workspace.execute(
        convertToSearch,
        { parent: folder, node: s },
        [{ type: "childOf", parent: folder }],
        `S${String(i)}`,
      );
    }
    const collapsedTree = buildTestOutlineTree(workspace, folder);
    strictEqual(collapsedTree.visible.length, 5);
    strictEqual(
      collapsedTree.visible.every((row) => !row.expanded && row.canExpand),
      true,
    );
    // Explicitly expanding just the first search loads only its direct matches (4 rows), without evaluating any collapsed search.
    const originalReadLiveSearch = workspace.readLiveSearch.bind(workspace);
    let liveSearchCalls = 0;
    workspace.readLiveSearch = (...args) => {
      liveSearchCalls += 1;
      return originalReadLiveSearch(...args);
    };
    try {
      const expandedFirst = buildTestOutlineTree(workspace, folder, {
        expanded: new Map([[collapsedTree.visible[0]!.pathKey, true]]),
      });
      strictEqual(expandedFirst.visible.length, 9);
      strictEqual(liveSearchCalls, 0);
    } finally {
      workspace.readLiveSearch = originalReadLiveSearch;
    }
  } finally {
    workspace.close();
  }
});

test("focus-target selection boundary preserves overlays and explicitly selected row editors, clears controls and descendants, and global shortcut guard blocks interactive controls", () => {
  const parentSelected = selectSinglePath("root/parent");
  // No selection -> never clears.
  strictEqual(shouldClearSelectionOnFocusTarget(EMPTY_SELECTION, { inOverlay: false, isOwnRowTextbox: false }), false);
  // Overlays (Command Line dialog, context menus, option listboxes) preserve selection while open.
  strictEqual(shouldClearSelectionOnFocusTarget(parentSelected, { inOverlay: true, isOwnRowTextbox: false }), false);
  // Returning focus to the explicitly selected row's own editor preserves selection (e.g. closing Ctrl+K).
  strictEqual(
    shouldClearSelectionOnFocusTarget(parentSelected, {
      inOverlay: false,
      isOwnRowTextbox: true,
      rowPathKey: "root/parent",
    }),
    false,
  );
  // Focusing any interactive control (hidden-fields toggle button, checkbox, tag chip, toolbar button) exits selection.
  strictEqual(shouldClearSelectionOnFocusTarget(parentSelected, { inOverlay: false, isOwnRowTextbox: false }), true);
  // Focusing a descendant row's editor exits ancestor selection even though the descendant is visually highlighted.
  strictEqual(isRowEffectivelySelected(parentSelected, "root/parent/field"), true);
  strictEqual(
    shouldClearSelectionOnFocusTarget(parentSelected, {
      inOverlay: false,
      isOwnRowTextbox: true,
      rowPathKey: "root/parent/field",
    }),
    true,
  );
  // Focusing an unrelated or non-row textbox (e.g. column header, search query, another surface) exits selection.
  strictEqual(
    shouldClearSelectionOnFocusTarget(parentSelected, {
      inOverlay: false,
      isOwnRowTextbox: true,
      rowPathKey: "root/sibling",
    }),
    true,
  );
  strictEqual(
    shouldClearSelectionOnFocusTarget(parentSelected, {
      inOverlay: false,
      isOwnRowTextbox: false,
      rowPathKey: undefined,
    }),
    true,
  );

  // Global shortcut interactive-control guard: blocks controls & contenteditable, allows body / non-interactive targets.
  const match = (matched: boolean, isContentEditable = false) => ({
    closest: () => (matched ? {} : null),
    isContentEditable,
  });
  strictEqual(isInteractiveControlTarget(null), false);
  strictEqual(isInteractiveControlTarget(match(false)), false);
  strictEqual(isInteractiveControlTarget(match(true)), true);
  strictEqual(isInteractiveControlTarget(match(false, true)), true);
});
