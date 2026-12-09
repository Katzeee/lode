// Purpose: Guards reference-aligned search conversion, unnamed/contextual queries, causal edits, and concurrent Supertag role/tag convergence.

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addFieldOption,
  addSupertagSearchTab,
  addTag,
  appendSearchClause,
  configureField,
  convertToPlainNode,
  convertToSearch,
  convertToSupertag,
  create,
  createOptionalField,
  createSupertag,
  deleteOccurrence,
  editText,
  insertOptionalField,
  insertReference,
  isProjected,
  removeTag,
  replaceFieldValue,
  setDateValue,
  setDone,
  setSearchExpression,
  setShowCheckbox,
  setViewType,
  Workspace,
  type NodeId,
  type SearchClauseSpec,
} from "../index.ts";
import { newNodeId } from "../store/node-id.ts";
import { editorCommand } from "../workspace/command-scope.ts";

function open(t: TestContext, peer = 1n): Workspace {
  const workspace = Workspace.create(peer);
  t.after(() => workspace.close());
  return workspace;
}

function named(workspace: Workspace, name: string, owner = workspace.system.home): NodeId {
  return workspace.execute((scope) => {
    const node = create(scope, owner);
    ok(node);
    editText(scope, node, [{ insert: name }]);
    return node;
  });
}

function withTag(_workspace: Workspace, tag: NodeId): readonly SearchClauseSpec[] {
  return [{ type: "supertag", tag }];
}

function exchange(a: Workspace, b: Workspace): void {
  const fromA = a.version();
  const fromB = b.version();
  a.importUpdates(b.exportUpdates(fromA));
  b.importUpdates(a.exportUpdates(fromB));
}

test("conversion keeps identity, title, and references across Undo and Redo", (t) => {
  const w = open(t);
  const folder = named(w, "Folder");
  const node = named(w, "Subject");
  const topic = w.execute(createSupertag, "Topic");
  ok(w.execute(insertReference, { workspace: w.id, node }, { kind: "insert", parent: folder }));

  const query = withTag(w, topic);
  equal(w.execute(convertToSearch, { parent: w.system.home, node }, query, "Search"), node);
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === node)?.kind, "search");
  equal(w.readLiveSearch(node)?.primarySupertag, topic);
  equal(w.readOutline(folder).rows.find((row) => row.node === node)?.link, "reference");

  ok(w.undo());
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === node)?.kind, undefined);
  equal(w.readLiveSearch(node), undefined);
  equal(w.readOutline(folder).rows.find((row) => row.node === node)?.link, "reference");

  ok(w.redo());
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === node)?.kind, "search");
  equal(w.readLiveSearch(node)?.primarySupertag, topic);
});

test("inherited template rows do not block conversion, but local children or references do", (t) => {
  const w = open(t);
  const tag = w.execute(createSupertag, "Template");
  named(w, "Default line", tag);
  const instance = named(w, "Leaf instance");
  ok(w.execute(addTag, [instance], tag));
  equal(w.readOutline(instance).rows.length, 1);

  const query = withTag(w, tag);
  equal(w.execute(convertToSearch, { parent: w.system.home, node: instance }, query, "Search"), instance);

  const withChild = named(w, "Has child");
  named(w, "Child", withChild);
  equal(w.execute(convertToSearch, { parent: w.system.home, node: withChild }, query, "Search"), undefined);

  const withRef = named(w, "Has ref");
  const target = named(w, "Target");
  ok(w.execute(insertReference, { workspace: w.id, node: target }, { kind: "insert", parent: withRef }));
  equal(w.execute(convertToSearch, { parent: w.system.home, node: withRef }, query, "Search"), undefined);
});

test("intentional difference from the reference system: convertToPlainNode clears type, view, and tags directly without trashing the metanode, and Undo restores all", (t) => {
  const w = open(t);
  const urlNode = w.execute(
    editorCommand((writer) => {
      const id = newNodeId();
      writer.create([{ id, parent: writer.graph.system.home, listed: true, kind: "url" }]);
      return id;
    }),
  );
  ok(w.execute(editText, urlNode, [{ insert: "https://lode.example" }]));
  const topic = w.execute(createSupertag, "Topic");
  ok(w.execute(addTag, [urlNode], topic));

  const query = withTag(w, topic);
  equal(w.execute(convertToSearch, { parent: w.system.home, node: urlNode }, query, "Search"), urlNode);
  ok(w.execute(setViewType, urlNode, "table"));
  ok(w.execute(convertToPlainNode, urlNode));

  equal(w.readOutline(w.system.home).rows.find((row) => row.node === urlNode)?.kind, undefined);
  equal(w.readLiveSearch(urlNode), undefined);
  deepStrictEqual(w.readNodeHeader(urlNode).tags, []);
  equal(w.readNodeView(urlNode).config.viewType, "outline");
  // Intentional difference: internal metanode is not deposited into Trash.
  equal(w.readOutline(w.system.trash).rows.length, 0);

  ok(w.undo());
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === urlNode)?.kind, "search");
  equal(w.readLiveSearch(urlNode)?.primarySupertag, topic);
  deepStrictEqual(
    w.readNodeHeader(urlNode).tags.map((tag) => tag.node),
    [topic],
  );
  equal(w.readNodeView(urlNode).config.viewType, "table");
});

test("local search matches named direct and extended instances and excludes unnamed nodes per reference JS", (t) => {
  const w = open(t);
  const parent = w.execute(createSupertag, "Work");
  const childTag = w.execute(createSupertag, "Task");
  ok(w.execute(addTag, [childTag], parent));

  const namedHit = named(w, "Write spec");
  const extendedHit = named(w, "Fix bug");
  const unnamedNode = w.execute(create, w.system.home);
  ok(unnamedNode);
  ok(w.execute(addTag, [namedHit], parent));
  ok(w.execute(addTag, [extendedHit, unnamedNode], childTag));

  const search = named(w, "All work");
  equal(w.execute(convertToSearch, { parent: w.system.home, node: search }, withTag(w, parent), "Search"), search);

  const hits = w.readLiveSearch(search)?.matches.map((m) => m.node) ?? [];
  ok(hits.includes(namedHit), "named direct instance matches");
  ok(hits.includes(extendedHit), "named extended instance matches");
  ok(!hits.includes(unnamedNode), "unnamed node excluded by JS nameOrComputedName gate");
  ok(!hits.includes(childTag), "extending supertag definition is not itself a result");

  // Naming the node makes it appear immediately.
  ok(w.execute(editText, unnamedNode, [{ insert: "Named later" }]));
  ok((w.readLiveSearch(search)?.matches.map((m) => m.node) ?? []).includes(unnamedNode));

  // Renaming the supertag preserves query identity.
  ok(w.execute(editText, parent, [{ retain: 4 }, { insert: " Stream" }]));
  const hitsAfterRename = w.readLiveSearch(search)?.matches.map((m) => m.node) ?? [];
  equal(hitsAfterRename.length, 3);
});

test("a projected template search evaluates relative to each instance context without materializing", (t) => {
  const w = open(t);
  const project = w.execute(createSupertag, "Project");
  const task = w.execute(createSupertag, "Task");
  const templateSearch = named(w, "Project tasks", project);
  const query: readonly SearchClauseSpec[] = [
    { type: "supertag", tag: task },
    { type: "ownedBy", owner: "parent" },
  ];
  equal(w.execute(convertToSearch, { parent: project, node: templateSearch }, query, "Search"), templateSearch);

  const alpha = named(w, "Alpha");
  const beta = named(w, "Beta");
  ok(w.execute(addTag, [alpha], project));
  ok(w.execute(addTag, [beta], project));

  const alphaTask = named(w, "Alpha task", alpha);
  const betaTask = named(w, "Beta task", beta);
  const outsideTask = named(w, "Outside task");
  ok(w.execute(addTag, [alphaTask, betaTask, outsideTask], task));

  const alphaProjected = w.readOutline(alpha).rows[0]!.node;
  const betaProjected = w.readOutline(beta).rows[0]!.node;
  ok(isProjected(alphaProjected));
  ok(isProjected(betaProjected));

  deepStrictEqual(
    w.readLiveSearch(alphaProjected)?.matches.map((m) => m.node),
    [alphaTask],
  );
  deepStrictEqual(
    w.readLiveSearch(betaProjected)?.matches.map((m) => m.node),
    [betaTask],
  );

  // Editing the projected query forks only Alpha's copy; Beta and template stay unchanged.
  ok(w.execute(setSearchExpression, alphaProjected, withTag(w, task)));
  const alphaCopy = w.readOutline(alpha).rows[0]!.node;
  equal(isProjected(alphaCopy), false);
  equal(w.readLiveSearch(alphaCopy)?.matches.length, 3);
  deepStrictEqual(
    w.readLiveSearch(betaProjected)?.matches.map((m) => m.node),
    [betaTask],
  );
});

test("concurrent clause additions to a graph search expression merge per clause and isolate Undo per peer", (t) => {
  const a = open(t, 2n);
  const node = named(a, "Saved search");
  const tag1 = a.execute(createSupertag, "Tag1");
  const tag2 = a.execute(createSupertag, "Tag2");
  const hitBoth = named(a, "Both tags");
  const hitOnly1 = named(a, "Only 1");
  const hitOnly2 = named(a, "Only 2");
  ok(a.execute(addTag, [hitBoth], tag1));
  ok(a.execute(addTag, [hitBoth], tag2));
  ok(a.execute(addTag, [hitOnly1], tag1));
  ok(a.execute(addTag, [hitOnly2], tag2));
  equal(a.execute(convertToSearch, { parent: a.system.home, node }, [], "Search"), node);

  const b = Workspace.open(a.snapshot(), 1n);
  t.after(() => b.close());

  // Peer 2 adds #Tag1 while Peer 1 concurrently adds #Tag2: both clauses survive and combine as AND.
  ok(a.execute(appendSearchClause, node, { type: "supertag", tag: tag1 }));
  ok(b.execute(appendSearchClause, node, { type: "supertag", tag: tag2 }));

  exchange(a, b);
  deepStrictEqual(
    a.readLiveSearch(node)?.matches.map((m) => m.node),
    [hitBoth],
  );
  deepStrictEqual(
    b.readLiveSearch(node)?.matches.map((m) => m.node),
    [hitBoth],
  );

  // Undoing peer 1 withdraws only #Tag2, leaving #Tag1 intact on both replicas.
  ok(b.undo());
  exchange(a, b);
  deepStrictEqual(new Set(a.readLiveSearch(node)?.matches.map((m) => m.node)), new Set([hitBoth, hitOnly1]));
  deepStrictEqual(new Set(b.readLiveSearch(node)?.matches.map((m) => m.node)), new Set([hitBoth, hitOnly1]));
});

test("concurrent Supertag conversion beats search/plain conversions and stays taggable both with and without initial tags", (t) => {
  for (const initiallyTagged of [true, false]) {
    const a = open(t, 1n);
    const host = named(a, "Instance");
    const node = named(a, "Subject");
    const topic = a.execute(createSupertag, "Topic");
    const query = withTag(a, topic);
    if (initiallyTagged) {
      ok(a.execute(addTag, [node], topic));
    }
    const b = Workspace.open(a.snapshot(), 2n);
    t.after(() => b.close());

    const at = { parent: a.system.home, node };
    if (!initiallyTagged) {
      ok(a.execute(addTag, [node], topic));
    }
    ok(a.execute(convertToSearch, at, query, "Search"));
    ok(a.execute(convertToPlainNode, node));
    ok(a.execute(convertToSearch, at, query, "Search"));

    ok(b.execute(convertToSupertag, [node], b.system.home));

    let peer = 10n;
    const check = (granted: boolean) => {
      exchange(a, b);
      for (const replica of [a, b]) {
        const reopened = Workspace.open(replica.snapshot(), peer++);
        try {
          equal(
            reopened.readOutline(reopened.system.home).rows.find((row) => row.node === node)?.kind,
            granted ? "tagDef" : "search",
          );
          equal(reopened.readNodeHeader(node).isSupertag, granted);
          equal(reopened.canTagFromText(host, node), granted);
          equal(reopened.execute(addTag, [host], node), granted);
          deepStrictEqual(reopened.readNodeHeader(node).tags, []);
          equal(reopened.readLiveSearch(node)?.primarySupertag, granted ? undefined : topic);
          if (granted) {
            ok(reopened.execute(removeTag, [node], reopened.system.supertag));
            equal(reopened.readNodeHeader(node).isSupertag, false);
            equal(reopened.readOutline(reopened.system.home).rows.find((row) => row.node === node)?.kind, "tagDef");
            ok(reopened.undo());
            equal(reopened.readNodeHeader(node).isSupertag, true);
          }
        } finally {
          reopened.close();
        }
      }
    };

    check(true);
    ok(b.undo());
    check(false);
    ok(b.redo());
    check(true);
  }
});

test("concurrent convertToPlainNode keeps old tags cleared when only one replica undoes, and re-adding a cleared tag works", (t) => {
  const a = open(t, 1n);
  const node = named(a, "Subject");
  const topic = a.execute(createSupertag, "Topic");
  const query = withTag(a, topic);
  equal(a.execute(convertToSearch, { parent: a.system.home, node }, query, "Search"), node);
  ok(a.execute(addTag, [node], topic));

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  ok(a.execute(convertToPlainNode, node));
  ok(b.execute(convertToPlainNode, node));
  exchange(a, b);

  // Undoing only A keeps node plain and #Topic cleared on both replicas.
  ok(a.undo());
  exchange(a, b);
  for (const w of [a, b]) {
    equal(w.readLiveSearch(node), undefined);
    deepStrictEqual(w.readNodeHeader(node).tags, []);
  }

  // Redo A then undo only B: still plain and cleared on both replicas.
  ok(a.redo());
  exchange(a, b);
  ok(b.undo());
  exchange(a, b);
  for (const w of [a, b]) {
    equal(w.readLiveSearch(node), undefined);
    deepStrictEqual(w.readNodeHeader(node).tags, []);
  }

  // Re-adding #Topic after clear restores it; Undo hides it again.
  ok(a.execute(addTag, [node], topic));
  exchange(a, b);
  deepStrictEqual(
    b.readNodeHeader(node).tags.map((tag) => tag.node),
    [topic],
  );
  ok(a.undo());
  exchange(a, b);
  deepStrictEqual(b.readNodeHeader(node).tags, []);

  // Undoing the last remaining clear restores both search and #Topic.
  ok(a.undo());
  exchange(a, b);
  for (const w of [a, b]) {
    equal(w.readLiveSearch(node)?.primarySupertag, topic);
    deepStrictEqual(
      w.readNodeHeader(node).tags.map((tag) => tag.node),
      [topic],
    );
  }
});

test("convertToPlainNode then concurrent re-addTag preserves independent Undo and fresh-append ordering", (t) => {
  const a = open(t, 1n);
  const oldTag = a.execute(createSupertag, "Old");
  const freshTag = a.execute(createSupertag, "Fresh");
  const node = named(a, "Subject");
  equal(a.execute(convertToSearch, { parent: a.system.home, node }, withTag(a, oldTag), "Search"), node);
  ok(a.execute(addTag, [node], oldTag));
  const tagsOf = (w: Workspace) => w.readNodeHeader(node).tags.map((tag) => tag.node);
  deepStrictEqual(tagsOf(a), [oldTag]);

  // Clear document type + tags, then fork two replicas that concurrently re-add oldTag.
  ok(a.execute(convertToPlainNode, node));
  deepStrictEqual(tagsOf(a), []);

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());
  ok(a.execute(addTag, [node], oldTag));
  ok(b.execute(addTag, [node], oldTag));
  exchange(a, b);
  deepStrictEqual(tagsOf(a), [oldTag]);
  deepStrictEqual(tagsOf(b), [oldTag]);

  // Undoing A must not drop B's independent re-add; undoing B keeps A's once A redoes.
  ok(a.undo());
  exchange(a, b);
  deepStrictEqual(tagsOf(a), [oldTag]);
  deepStrictEqual(tagsOf(b), [oldTag]);

  ok(a.redo());
  exchange(a, b);
  ok(b.undo());
  exchange(a, b);
  deepStrictEqual(tagsOf(a), [oldTag]);
  deepStrictEqual(tagsOf(b), [oldTag]);

  ok(a.undo());
  exchange(a, b);
  deepStrictEqual(tagsOf(a), []);
  deepStrictEqual(tagsOf(b), []);

  // Re-adding oldTag after freshTag appends to the end instead of resurrecting an old slot.
  ok(a.execute(addTag, [node], freshTag));
  ok(a.execute(addTag, [node], oldTag));
  deepStrictEqual(tagsOf(a), [freshTag, oldTag]);
});

test("concurrent materialization with reordered or expanded template tags preserves stable entry identity across sync, reopen, and Undo/Redo", (t) => {
  const a = open(t, 1n);
  const tagX = a.execute(createSupertag, "X");
  const tagY = a.execute(createSupertag, "Y");
  const tagZ = a.execute(createSupertag, "Z");
  const container = a.execute(createSupertag, "Container");
  const templateRow = named(a, "Template row", container);
  ok(a.execute(addTag, [templateRow], tagX));
  ok(a.execute(addTag, [templateRow], tagY));

  const inst = named(a, "Instance");
  ok(a.execute(addTag, [inst], container));
  const proj = a.readOutline(inst).rows[0]!.node;
  ok(isProjected(proj));

  // Fork replica B from the same instance snapshot.
  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  // A removes X on the projection (materializing copy with [Y]).
  ok(a.execute(removeTag, [proj], tagX));
  const copy = a.readOutline(inst).rows[0]!.node;
  equal(isProjected(copy), false);
  deepStrictEqual(
    a.readNodeHeader(copy).tags.map((tag) => tag.node),
    [tagY],
  );

  // B offline removes and re-adds X on the template source ([Y, X]) and also adds Z ([Y, X, Z]), then edits the projection text.
  ok(b.execute(removeTag, [templateRow], tagX));
  ok(b.execute(addTag, [templateRow], tagX));
  ok(b.execute(addTag, [templateRow], tagZ));
  ok(b.execute(editText, proj, [{ insert: " edited" }]));
  equal(b.readOutline(inst).rows[0]!.node, copy);
  deepStrictEqual(
    b.readNodeHeader(copy).tags.map((tag) => tag.node),
    [tagY, tagX, tagZ],
  );

  // Sync + snapshot reopen: A's removal of the old X entry never touches Y or B's fresh X/Z entries.
  exchange(a, b);
  const reopened = Workspace.open(a.snapshot(), 3n);
  t.after(() => reopened.close());
  for (const replica of [a, b, reopened]) {
    deepStrictEqual(
      replica.readNodeHeader(copy).tags.map((tag) => tag.node),
      [tagY, tagX, tagZ],
    );
  }

  // Undo and Redo of A's removal keep Y and Z continuously visible on every replica.
  ok(a.undo());
  exchange(a, b);
  for (const replica of [a, b]) {
    deepStrictEqual(
      replica.readNodeHeader(copy).tags.map((tag) => tag.node),
      [tagX, tagY, tagZ],
    );
  }

  ok(a.redo());
  exchange(a, b);
  for (const replica of [a, b]) {
    deepStrictEqual(
      replica.readNodeHeader(copy).tags.map((tag) => tag.node),
      [tagY, tagX, tagZ],
    );
  }
});

test("single execute adding a tag to a template row and then to its projection keeps both entries distinct", (t) => {
  const a = open(t, 1n);
  const tagX = a.execute(createSupertag, "X");
  const tagY = a.execute(createSupertag, "Y");
  const container = a.execute(createSupertag, "Container");
  const templateRow = named(a, "Template row", container);

  const inst = named(a, "Instance");
  ok(a.execute(addTag, [inst], container));
  const proj = a.readOutline(inst).rows[0]!.node;
  ok(isProjected(proj));

  a.execute((scope) => {
    ok(addTag(scope, [templateRow], tagX));
    ok(addTag(scope, [proj], tagY));
  });

  const copy = a.readOutline(inst).rows[0]!.node;
  equal(isProjected(copy), false);
  const reopened = Workspace.open(a.snapshot(), 2n);
  t.after(() => reopened.close());
  for (const replica of [a, reopened]) {
    deepStrictEqual(
      replica.readNodeHeader(copy).tags.map((tag) => tag.node),
      [tagX, tagY],
    );
  }

  // Removing either tag leaves the other intact because each entry has a distinct command-scoped id.
  ok(a.execute(removeTag, [copy], tagY));
  deepStrictEqual(
    a.readNodeHeader(copy).tags.map((tag) => tag.node),
    [tagX],
  );
  ok(a.undo());
  ok(a.execute(removeTag, [copy], tagX));
  deepStrictEqual(
    a.readNodeHeader(copy).tags.map((tag) => tag.node),
    [tagY],
  );
  ok(a.undo());

  // Undo and Redo of the combined execute stay consistent.
  ok(a.undo());
  ok(isProjected(a.readOutline(inst).rows[0]!.node));
  deepStrictEqual(a.readNodeHeader(templateRow).tags, []);
  ok(a.redo());
  deepStrictEqual(
    a.readNodeHeader(copy).tags.map((tag) => tag.node),
    [tagX, tagY],
  );
});

test("concurrent same-order tag additions break ties numerically by peer id rather than lexically", (t) => {
  const origin = open(t, 1n);
  const tagX = origin.execute(createSupertag, "X");
  const tagY = origin.execute(createSupertag, "Y");
  const first = named(origin, "First");
  const second = named(origin, "Second");

  const p2 = Workspace.open(origin.snapshot(), 2n);
  const p10 = Workspace.open(origin.snapshot(), 10n);
  t.after(() => {
    p2.close();
    p10.close();
  });

  // Peer 2 < Peer 10 numerically (whereas "10" < "2" lexically) in both tag assignments.
  ok(p2.execute(addTag, [first], tagX));
  ok(p10.execute(addTag, [first], tagY));
  ok(p10.execute(addTag, [second], tagX));
  ok(p2.execute(addTag, [second], tagY));

  exchange(p2, p10);
  const reopened = Workspace.open(p2.snapshot(), 3n);
  t.after(() => reopened.close());

  for (const replica of [p2, p10, reopened]) {
    deepStrictEqual(
      replica.readNodeHeader(first).tags.map((tag) => tag.node),
      [tagX, tagY],
    );
    deepStrictEqual(
      replica.readNodeHeader(second).tags.map((tag) => tag.node),
      [tagY, tagX],
    );
  }
});

test("converting an ancestor folder to a Supertag keeps its tagged child in that tag's homepage across Undo, Redo, and reopen", (t) => {
  const w = open(t, 1n);
  const task = w.execute(createSupertag, "Task");
  const folder = named(w, "Folder");
  const child = named(w, "Named child", folder);
  ok(w.execute(addTag, [child], task));

  const taskDefaultTab = w.readSupertagHomepage(task)!.entries[0]!.node;
  deepStrictEqual(
    w.readLiveSearch(taskDefaultTab)?.matches.map((m) => m.node),
    [child],
  );

  // Converting Folder to a Supertag in place must not disqualify its tagged ordinary child.
  ok(w.execute(convertToSupertag, [folder], w.system.home));
  deepStrictEqual(
    w.readLiveSearch(taskDefaultTab)?.matches.map((m) => m.node),
    [child],
  );

  ok(w.undo());
  deepStrictEqual(
    w.readLiveSearch(taskDefaultTab)?.matches.map((m) => m.node),
    [child],
  );

  ok(w.redo());
  const reopened = Workspace.open(w.snapshot(), 2n);
  t.after(() => reopened.close());
  deepStrictEqual(
    reopened.readLiveSearch(taskDefaultTab)?.matches.map((m) => m.node),
    [child],
  );
});

test("CRDT-native graph search expressions evaluate field predicates, logical/relational/comparison operators, keywords, regex, and direct outline edits without leaking clauses into search results", (t) => {
  const w = open(t, 1n);
  const task = w.execute(createSupertag, "Task");
  const bug = w.execute(createSupertag, "Bug");
  ok(w.execute(setShowCheckbox, task, true));

  const priority = w.execute(createOptionalField, task, "Priority");
  const points = w.execute(createOptionalField, task, "Points");
  const due = w.execute(createOptionalField, task, "Due");
  ok(priority && points && due);
  ok(w.execute(configureField, priority.field, { dataType: "options" }));
  ok(w.execute(configureField, points.field, { dataType: "integer" }));
  ok(w.execute(configureField, due.field, { dataType: "date" }));

  const p0 = w.execute(addFieldOption, priority.field, "P0");
  const p1 = w.execute(addFieldOption, priority.field, "P1");
  ok(p0 && p1);

  const hub = named(w, "Release Hub");
  const t1 = named(w, "Release 1", hub);
  const t2 = named(w, "Release 2", hub);
  const t3 = named(w, "Backlog item");
  ok(w.execute(addTag, [t1, t2], task));
  ok(w.execute(addTag, [t3], bug));
  ok(w.execute(setDone, t2, true));

  // Populate fields on t1 and t2.
  const t1Pri = w.execute(insertOptionalField, t1, priority.field)!;
  ok(w.execute(replaceFieldValue, t1Pri, p0));
  const t1Pts = w.execute(insertOptionalField, t1, points.field)!;
  ok(w.execute(editText, w.readOutline(t1Pts).rows[0]!.node, [{ insert: "8" }]));
  const t1Due = w.execute(insertOptionalField, t1, due.field)!;
  ok(w.execute(setDateValue, w.readOutline(t1Due).rows[0]!.node, "2026-04-10"));

  const t2Pri = w.execute(insertOptionalField, t2, priority.field)!;
  ok(w.execute(replaceFieldValue, t2Pri, p1));
  const t2Pts = w.execute(insertOptionalField, t2, points.field)!;
  ok(w.execute(editText, w.readOutline(t2Pts).rows[0]!.node, [{ insert: "3" }]));
  const t2Due = w.execute(insertOptionalField, t2, due.field)!;
  ok(w.execute(setDateValue, w.readOutline(t2Due).rows[0]!.node, "2026-04-20"));

  // t3 links to hub via reference child.
  ok(w.execute(insertReference, { workspace: w.id, node: hub }, { kind: "insert", parent: t3 }));

  const search = named(w, "Query");
  ok(w.execute(convertToSearch, { parent: w.system.home, node: search }, [], "Query"));
  const exprContainer = w.readSearchExpressionContainer(search);
  ok(exprContainer !== undefined && !isProjected(exprContainer));
  equal(w.canNavigateTo(exprContainer), false);

  // 1. Field equals option node + TODO AND NOT DONE.
  ok(
    w.execute(setSearchExpression, search, [
      { type: "supertag", tag: task },
      { type: "field", field: priority.field, match: { kind: "equals", value: p0 } },
      { type: "todo" },
      { type: "done", done: false },
    ]),
  );
  deepStrictEqual(
    w.readLiveSearch(search)?.matches.map((m) => m.node),
    [t1],
  );
  ok(w.describeSearchExpression(search).includes("#Task"));
  ok(w.describeSearchExpression(search).includes("Priority = P0"));

  // Bare TODO matches checked tasks too (showCheckbox gate, matching reference Hme).
  ok(w.execute(setSearchExpression, search, [{ type: "todo" }]));
  deepStrictEqual(new Set(w.readLiveSearch(search)?.matches.map((m) => m.node)), new Set([t1, t2]));
  ok(w.execute(setSearchExpression, search, [{ type: "text", text: "TODO" }]));
  deepStrictEqual(new Set(w.readLiveSearch(search)?.matches.map((m) => m.node)), new Set([t1, t2]));

  // Idempotent setSearchExpression preserves clause identity, version, Trash, and Undo stack.
  const clauseIdBefore = w.readOutline(exprContainer).rows[0]!.node;
  const versionBeforeIdempotent = w.version();
  const trashCountBefore = w.readOutline(w.system.trash).rows.length;
  equal(w.execute(setSearchExpression, search, [{ type: "text", text: "TODO" }]), false);
  deepStrictEqual(w.version(), versionBeforeIdempotent);
  equal(w.readOutline(exprContainer).rows[0]!.node, clauseIdBefore);
  equal(w.readOutline(w.system.trash).rows.length, trashCountBefore);

  // 2. OR + NOT combination: (#Task OR #Bug) AND NOT DONE.
  ok(
    w.execute(setSearchExpression, search, [
      {
        type: "or",
        clauses: [
          { type: "supertag", tag: task },
          { type: "supertag", tag: bug },
        ],
      },
      { type: "not", clause: { type: "done", done: true } },
    ]),
  );
  deepStrictEqual(new Set(w.readLiveSearch(search)?.matches.map((m) => m.node)), new Set([t1, t3]));

  // 3. Field set / notSet / notDefined + numeric GT + date LT.
  ok(
    w.execute(setSearchExpression, search, [
      { type: "field", field: priority.field, match: { kind: "set" } },
      { type: "gt", field: points.field, value: "5" },
      { type: "lt", field: due.field, value: "2026-04-15" },
    ]),
  );
  deepStrictEqual(
    w.readLiveSearch(search)?.matches.map((m) => m.node),
    [t1],
  );

  // 4. LINKS TO matches both direct reference (t3 -> hub) and field value reference (t1 -> p0).
  ok(w.execute(setSearchExpression, search, [{ type: "linksTo", target: hub }]));
  deepStrictEqual(
    w.readLiveSearch(search)?.matches.map((m) => m.node),
    [t3],
  );
  ok(w.execute(setSearchExpression, search, [{ type: "linksTo", target: p0 }]));
  deepStrictEqual(
    w.readLiveSearch(search)?.matches.map((m) => m.node),
    [t1],
  );

  // 5. Regex and substring text clauses never match their own query literal nodes (excluded from LiveSearch and global index).
  ok(w.execute(setSearchExpression, search, [{ type: "text", text: "/^Release\\s+\\d+$/i" }]));
  deepStrictEqual(new Set(w.readLiveSearch(search)?.matches.map((m) => m.node)), new Set([t1, t2]));

  ok(w.execute(setSearchExpression, search, [{ type: "text", text: "Backlog" }]));
  deepStrictEqual(
    w.readLiveSearch(search)?.matches.map((m) => m.node),
    [t3],
  );
  const literalClause = w.readOutline(exprContainer).rows[0]!.node as NodeId;
  equal(w.readSearchIndexRecord(literalClause).entry, undefined);

  // 6. Direct outline editing on the expression container updates matches immediately and supports Undo.
  ok(w.execute(deleteOccurrence, { parent: exprContainer, node: literalClause }));
  ok(w.execute(insertReference, { workspace: w.id, node: bug }, { kind: "insert", parent: exprContainer }));
  deepStrictEqual(
    w.readLiveSearch(search)?.matches.map((m) => m.node),
    [t3],
  );
  ok(w.undo());
  deepStrictEqual(w.readLiveSearch(search)?.matches ?? [], []);
});

test("projected search expression preserves instance context on direct clause edits without mutating template or sibling instances", (t) => {
  const w = open(t, 1n);
  const project = w.execute(createSupertag, "Project");
  const templateSearch = named(w, "Items", project);
  ok(w.execute(convertToSearch, { parent: project, node: templateSearch }, [{ type: "text", text: "foo" }], "Items"));

  const hitFoo = named(w, "foo match");
  const hitBar = named(w, "bar match");

  const instA = named(w, "Inst A");
  const instB = named(w, "Inst B");
  ok(w.execute(addTag, [instA, instB], project));

  const projA = w.readOutline(instA).rows[0]!.node;
  const projB = w.readOutline(instB).rows[0]!.node;
  ok(isProjected(projA) && isProjected(projB));

  const exprA = w.readSearchExpressionContainer(projA);
  const exprB = w.readSearchExpressionContainer(projB);
  ok(exprA !== undefined && isProjected(exprA));
  ok(exprB !== undefined && isProjected(exprB));

  const clauseFooA = w.readOutline(exprA).rows[0]!.node;
  ok(isProjected(clauseFooA));

  // Editing clause on instance A via standard editText materializes only A; template and B stay "foo".
  ok(w.execute(editText, clauseFooA, [{ delete: 3 }, { insert: "bar" }]));
  equal(isProjected(w.readOutline(instA).rows[0]!.node), false);
  ok(isProjected(w.readOutline(instB).rows[0]!.node));
  deepStrictEqual(
    w.readLiveSearch(w.readOutline(instA).rows[0]!.node)?.matches.map((m) => m.node),
    [hitBar],
  );
  deepStrictEqual(
    w.readLiveSearch(projB)?.matches.map((m) => m.node),
    [hitFoo],
  );
  deepStrictEqual(
    w.readLiveSearch(templateSearch)?.matches.map((m) => m.node),
    [hitFoo],
  );

  // Stale pre-materialization exprA address now resolves cleanly to A's materialized container.
  deepStrictEqual(
    w.readOutline(exprA).rows.map((r) => r.name.map((run) => run.text).join("")),
    ["bar"],
  );

  // Converting A's materialized search to plain and back to search with "NEW" retires the old creation
  // generation: even if the template is later edited to "template-only", the stale pre-materialization
  // `exprA` must NOT fall back to template rows or offer editable input, and writes must leave version unchanged.
  const copyA = w.readOutline(instA).rows[0]!.node as NodeId;
  ok(w.execute(convertToPlainNode, copyA));
  ok(w.execute(convertToSearch, { parent: instA, node: copyA }, [{ type: "text", text: "NEW" }], "Items"));
  ok(w.execute(setSearchExpression, templateSearch, [{ type: "text", text: "template-only" }]));
  const newExprA = w.readSearchExpressionContainer(copyA);
  ok(newExprA !== undefined && !isProjected(newExprA));
  const reopenedA = Workspace.open(w.snapshot(), 9n);
  t.after(() => reopenedA.close());
  for (const replica of [w, reopenedA]) {
    deepStrictEqual(
      replica.readOutline(newExprA).rows.map((r) => r.name.map((run) => run.text).join("")),
      ["NEW"],
    );
    const staleOutline = replica.readOutline(exprA);
    deepStrictEqual(staleOutline.rows, []);
    equal(staleOutline.offersChildInput, false);
  }
  const beforeStaleWrite = w.version();
  equal(w.execute(create, exprA), undefined);
  equal(w.execute(editText, clauseFooA, [{ insert: "!" }]), undefined);
  deepStrictEqual(w.version(), beforeStaleWrite);
  equal(w.readOutline(newExprA).rows.length, 1);

  // Nested instance: `readStableId` on a projected search expression stays invariant across first edit.
  const outer = w.execute(createSupertag, "Outer");
  const innerTpl = named(w, "Inner", outer);
  ok(w.execute(addTag, [innerTpl], project));
  const outerInst = named(w, "Outer Inst");
  ok(w.execute(addTag, [outerInst], outer));
  const nestedInner = w.readOutline(outerInst).rows[0]!.node;
  ok(isProjected(nestedInner));
  const nestedSearch = w.readOutline(nestedInner).rows[0]!.node;
  ok(isProjected(nestedSearch));
  const nestedExpr = w.readSearchExpressionContainer(nestedSearch);
  ok(nestedExpr !== undefined && isProjected(nestedExpr));
  const stableBefore = w.readStableId(nestedExpr);
  const addedClause = w.execute(create, nestedExpr);
  ok(addedClause);
  const stableAfter = w.readStableId(nestedExpr);
  const liveNestedExpr = w.readSearchExpressionContainer(
    w.readOutline(w.readOutline(outerInst).rows[0]!.node).rows[0]!.node,
  );
  equal(stableBefore, stableAfter);
  equal(stableAfter, liveNestedExpr);

  // Template switches generation BEFORE instance materializes: stale pre-switch address has a distinct
  // `readStableId` from the new generation, and writing to it fails cleanly without mutating or advancing version.
  const instC = named(w, "Inst C");
  ok(w.execute(addTag, [instC], project));
  const projC = w.readOutline(instC).rows[0]!.node;
  ok(isProjected(projC));
  const oldExprC = w.readSearchExpressionContainer(projC);
  ok(oldExprC !== undefined && isProjected(oldExprC));

  ok(w.execute(convertToPlainNode, templateSearch));
  ok(w.execute(convertToSearch, { parent: project, node: templateSearch }, [{ type: "text", text: "new" }], "Items"));
  const newExprC = w.readSearchExpressionContainer(projC);
  ok(newExprC !== undefined && isProjected(newExprC));
  ok(w.readStableId(oldExprC) !== w.readStableId(newExprC));

  const beforeTemplateStale = w.version();
  equal(w.execute(create, oldExprC), undefined);
  deepStrictEqual(w.version(), beforeTemplateStale);
  ok(isProjected(w.readOutline(instC).rows[0]!.node));
  deepStrictEqual(
    w.readOutline(newExprC).rows.map((r) => r.name.map((run) => run.text).join("")),
    ["new"],
  );

  // Even after C materializes from the new template generation, `oldExprC` still cannot read or write into C's new query.
  ok(w.execute(setViewType, projC, "table"));
  const copyC = w.readOutline(instC).rows[0]!.node as NodeId;
  const matNewExprC = w.readSearchExpressionContainer(copyC) as NodeId;
  ok(!w.readOutline(oldExprC).rows.some((r) => r.name.map((run) => run.text).join("") === "new"));
  const beforePostMatStale = w.version();
  equal(w.execute(create, oldExprC), undefined);
  deepStrictEqual(w.version(), beforePostMatStale);
  deepStrictEqual(
    w.readOutline(matNewExprC).rows.map((r) => r.name.map((run) => run.text).join("")),
    ["new"],
  );
});

test("materializer Undo preserves inherited text, operator, and tag clauses when another replica supports the copy", (t) => {
  const a = open(t, 1n);
  const project = a.execute(createSupertag, "Project");
  const task = a.execute(createSupertag, "Task");
  ok(a.execute(setShowCheckbox, task, true));
  const templateSearch = named(a, "Task search", project);
  ok(
    a.execute(
      convertToSearch,
      { parent: project, node: templateSearch },
      [
        { type: "text", text: "urgent" },
        { type: "not", clause: { type: "done", done: true } },
        { type: "supertag", tag: task },
      ],
      "Task search",
    ),
  );

  const openUrgentMine = named(a, "urgent mine task");
  const doneUrgentMine = named(a, "urgent mine done task");
  const openPlainMine = named(a, "plain mine task");
  const plainNoTag = named(a, "urgent mine plain");
  ok(a.execute(addTag, [openUrgentMine, doneUrgentMine, openPlainMine], task));
  ok(a.execute(setDone, [doneUrgentMine], true));

  const inst = named(a, "Alpha");
  ok(a.execute(addTag, [inst], project));
  const projSearch = a.readOutline(inst).rows[0]!.node;
  ok(isProjected(projSearch));

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  // Replica 1 materializes the instance search via setViewType, then syncs to Replica 2.
  ok(a.execute(setViewType, projSearch, "table"));
  const copySearch = a.readOutline(inst).rows[0]!.node;
  equal(isProjected(copySearch), false);
  exchange(a, b);

  // Replica 2 appends a "mine" text clause to the materialized copy -> hits only the 1 open urgent mine #Task.
  ok(b.execute(appendSearchClause, copySearch, { type: "text", text: "mine" }));
  exchange(a, b);
  deepStrictEqual(
    a.readLiveSearch(copySearch)?.matches.map((m) => m.node),
    [openUrgentMine],
  );

  // Replica 1 undoes its view switch: view reverts to outline, B's "mine" stays, and inherited
  // `urgent`, `NOT (DONE)`, and `#Task` all stay intact -> still matches the exact 1 open urgent mine #Task.
  ok(a.undo());
  exchange(a, b);
  for (const w of [a, b]) {
    equal(w.readNodeView(copySearch).config.viewType, "outline");
    deepStrictEqual(
      w.readLiveSearch(copySearch)?.matches.map((m) => m.node),
      [openUrgentMine],
    );
    const expr = w.readSearchExpressionContainer(copySearch);
    ok(expr !== undefined && !isProjected(expr));
    ok(w.readOutline(expr).rows.some((r) => r.name.map((run) => run.text).join("") === "mine"));
    ok(
      !w
        .readLiveSearch(copySearch)!
        .matches.some((m) => m.node === doneUrgentMine || m.node === openPlainMine || m.node === plainNoTag),
    );
  }
});

test("external plain node references match ownership descendants only, and bare inline dates support ranges while excluding pure date leaves", (t) => {
  const w = open(t, 1n);
  const folder = named(w, "My Folder");
  const child = named(w, "Child", folder);
  const decoy = named(w, "My Folder again");
  const external = named(w, "External Root");
  const externalChild = named(w, "External Child", external);
  ok(w.execute(insertReference, { workspace: w.id, node: external }, { kind: "insert", parent: folder }));

  const search = named(w, "Folder search");
  ok(w.execute(convertToSearch, { parent: w.system.home, node: search }, [], "Folder search"));
  const expr = w.readSearchExpressionContainer(search);
  ok(expr !== undefined && !isProjected(expr));

  // External reference to plain node `My Folder` matches ownership descendant `Child` only — never referenced `External` or its subtree.
  ok(w.execute(insertReference, { workspace: w.id, node: folder }, { kind: "insert", parent: expr }));
  deepStrictEqual(
    w.readLiveSearch(search)?.matches.map((m) => m.node),
    [child],
  );
  ok(
    !w
      .readLiveSearch(search)!
      .matches.some((m) => m.node === folder || m.node === decoy || m.node === external || m.node === externalChild),
  );

  // Bare inline date clause matches `Report` (Due 2026-04-10) for both exact date and containing range,
  // while excluding pure date leaves under both tuples and Home (`nr_isDateValueType`).
  const docTag = w.execute(createSupertag, "ReportTag");
  const dueField = w.execute(createOptionalField, docTag, "Due")!;
  ok(w.execute(configureField, dueField.field, { dataType: "date" }));
  const report = named(w, "Quarterly Report");
  ok(w.execute(addTag, [report], docTag));
  const dueTuple = w.execute(insertOptionalField, report, dueField.field)!;
  const dueVal = w.readOutline(dueTuple).rows[0]!.node;
  ok(w.execute(setDateValue, dueVal, "2026-04-10"));

  const bareHomeDate = w.execute(create, w.system.home)!;
  ok(w.execute(setDateValue, bareHomeDate, "2026-04-10"));

  // A date-titled node under Home WITH a child note OR a non-outline shared view is NOT a pure date leaf (`nr_isSimpleTextLine`), so both match.
  const datedWithChild = w.execute(create, w.system.home)!;
  ok(w.execute(setDateValue, datedWithChild, "2026-04-10"));
  named(w, "notes", datedWithChild);

  const datedTableNode = w.execute(create, w.system.home)!;
  ok(w.execute(setDateValue, datedTableNode, "2026-04-10"));
  ok(w.execute(setViewType, datedTableNode, "table"));

  const dateSearch = named(w, "Date search");
  ok(w.execute(convertToSearch, { parent: w.system.home, node: dateSearch }, [], "Date search"));
  const dateExpr = w.readSearchExpressionContainer(dateSearch);
  ok(dateExpr !== undefined && !isProjected(dateExpr));
  const dateClause = w.execute(create, dateExpr)!;
  ok(w.execute(setDateValue, dateClause, "2026-04-10"));

  deepStrictEqual(
    new Set(w.readLiveSearch(dateSearch)?.matches.map((m) => m.node)),
    new Set([report, datedWithChild, datedTableNode]),
  );
  ok(!w.readLiveSearch(dateSearch)!.matches.some((m) => m.node === dueVal || m.node === bareHomeDate));

  // Date range `2026-04-01/2026-04-30` contains `2026-04-10` via `dateMarkContains` (`temporal.contains`).
  ok(w.execute(setDateValue, dateClause, "2026-04-01/2026-04-30"));
  deepStrictEqual(
    new Set(w.readLiveSearch(dateSearch)?.matches.map((m) => m.node)),
    new Set([report, datedWithChild, datedTableNode]),
  );

  // Repeated `setSearchExpression` with duplicate reference clauses deduplicates cleanly without rewriting or trashing clauses.
  const dedupeSearch = named(w, "Dedupe search");
  const dupSpec: readonly SearchClauseSpec[] = [
    { type: "supertag", tag: docTag },
    { type: "supertag", tag: docTag },
    { type: "text", text: "mine" },
  ];
  ok(w.execute(convertToSearch, { parent: w.system.home, node: dedupeSearch }, dupSpec, "Dedupe search"));
  const dedupeExpr = w.readSearchExpressionContainer(dedupeSearch) as NodeId;
  const mineClauseId = w.readOutline(dedupeExpr).rows[1]!.node;
  const beforeRepeat = w.version();
  const trashCountBefore = w.readOutline(w.system.trash).rows.length;
  equal(w.execute(setSearchExpression, dedupeSearch, dupSpec), false);
  deepStrictEqual(w.version(), beforeRepeat);
  equal(w.readOutline(dedupeExpr).rows[1]!.node, mineClauseId);
  equal(w.readOutline(w.system.trash).rows.length, trashCountBefore);
});

test("reference-before-original clauses in template expressions and custom homepage search tabs survive creator Undo when another replica supports them", (t) => {
  // 1. Reference-before-original clause inside template expression: `(urgent OR DONE)` with a reference to `urgent` placed first.
  const a = open(t, 1n);
  const project = a.execute(createSupertag, "Project");
  const task = a.execute(createSupertag, "Task");
  ok(a.execute(setShowCheckbox, task, true));
  const tplSearch = named(a, "RefOrder Search", project);
  ok(
    a.execute(
      convertToSearch,
      { parent: project, node: tplSearch },
      [
        {
          type: "or",
          clauses: [
            { type: "text", text: "urgent" },
            { type: "done", done: true },
          ],
        },
      ],
      "RefOrder Search",
    ),
  );
  const tplExpr = a.readSearchExpressionContainer(tplSearch) as NodeId;
  const orTuple = a.readOutline(tplExpr).rows[0]!.node as NodeId;
  const urgentNode = a.readOutline(orTuple).rows[0]!.node as NodeId;
  ok(
    a.execute(insertReference, { workspace: a.id, node: urgentNode }, { kind: "insert", parent: tplExpr, position: 0 }),
  );

  const openUrgentMine = named(a, "urgent mine");
  const doneOtherMine = named(a, "other mine");
  ok(a.execute(addTag, [openUrgentMine, doneOtherMine], task));
  ok(a.execute(setDone, [doneOtherMine], true));

  const inst = named(a, "Inst");
  ok(a.execute(addTag, [inst], project));
  const projSearch = a.readOutline(inst).rows[0]!.node;
  ok(isProjected(projSearch));

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  ok(a.execute(setViewType, projSearch, "table"));
  const copySearch = a.readOutline(inst).rows[0]!.node as NodeId;
  exchange(a, b);
  ok(b.execute(appendSearchClause, copySearch, { type: "text", text: "mine" }));
  exchange(a, b);
  deepStrictEqual(
    a.readLiveSearch(copySearch)?.matches.map((m) => m.node),
    [openUrgentMine],
  );

  // Undoing A's view switch keeps `urgent` alive via deferred `boundOwner` binding when `OR` arrived after the reference.
  ok(a.undo());
  exchange(a, b);
  const reopened1 = Workspace.open(a.snapshot(), 3n);
  t.after(() => reopened1.close());
  for (const w of [a, b, reopened1]) {
    equal(w.readNodeView(copySearch).config.viewType, "outline");
    deepStrictEqual(
      w.readLiveSearch(copySearch)?.matches.map((m) => m.node),
      [openUrgentMine],
    );
  }

  // 2. Custom homepage search tab (`addSupertagSearchTab`): B switches its view, A undoes tab creation -> expression stays intact.
  const tab = a.execute(addSupertagSearchTab, task, {
    name: "Mine Tasks",
    clauses: [
      { type: "supertag", tag: task },
      { type: "text", text: "urgent" },
    ],
  });
  ok(tab);
  exchange(a, b);
  deepStrictEqual(
    a.readLiveSearch(tab)?.matches.map((m) => m.node),
    [openUrgentMine],
  );
  ok(b.execute(setViewType, tab, "outline"));
  exchange(a, b);
  ok(a.undo());
  exchange(a, b);
  const reopened2 = Workspace.open(a.snapshot(), 4n);
  t.after(() => reopened2.close());
  for (const w of [a, b, reopened2]) {
    equal(w.readNodeView(tab).config.viewType, "outline");
    ok(w.readSearchExpressionContainer(tab) !== undefined);
    deepStrictEqual(
      w.readLiveSearch(tab)?.matches.map((m) => m.node),
      [openUrgentMine],
    );
  }
});

test("declarative Undo matrix: normal-outline clause reference, first/subsequent setSearchExpression Undo, and independent clause Undo", (t) => {
  // 1. Normal-outline reference to a search clause (traversed before derived container): A switches view, B appends `mine`, A undoes.
  const a = open(t, 1n);
  const project = a.execute(createSupertag, "Project");
  const tplSearch = named(a, "OutlineRef Search", project);
  ok(
    a.execute(
      convertToSearch,
      { parent: project, node: tplSearch },
      [{ type: "text", text: "urgent" }],
      "OutlineRef Search",
    ),
  );
  const tplExpr = a.readSearchExpressionContainer(tplSearch) as NodeId;
  const urgentClause = a.readOutline(tplExpr).rows[0]!.node as NodeId;
  ok(a.execute(insertReference, { workspace: a.id, node: urgentClause }, { kind: "insert", parent: tplSearch }));

  const urgentMine = named(a, "urgent mine");
  const plainMine = named(a, "plain mine");
  const inst1 = named(a, "Inst 1");
  ok(a.execute(addTag, [inst1], project));
  const proj1 = a.readOutline(inst1).rows[0]!.node;
  ok(isProjected(proj1));

  // Also set up template "old" for first-edit and post-materialization `setSearchExpression` Undo.
  const oldTag = a.execute(createSupertag, "OldTpl");
  const oldSearch = named(a, "OldQuery", oldTag);
  ok(a.execute(convertToSearch, { parent: oldTag, node: oldSearch }, [{ type: "text", text: "old" }], "OldQuery"));
  const oldMine = named(a, "old mine");
  const newMine = named(a, "new mine");

  const instUnmat = named(a, "Inst Unmat");
  const instMat = named(a, "Inst Mat");
  ok(a.execute(addTag, [instUnmat, instMat], oldTag));
  const projUnmat = a.readOutline(instUnmat).rows[0]!.node;
  const projMat = a.readOutline(instMat).rows[0]!.node;
  ok(isProjected(projUnmat) && isProjected(projMat));
  ok(a.execute(setViewType, projMat, "table"));
  const copyMat = a.readOutline(instMat).rows[0]!.node as NodeId;

  // Existing non-template search for independent clause Undo.
  const standalone = named(a, "Standalone");
  const tagT = a.execute(createSupertag, "TagT");
  ok(a.execute(addTag, [oldMine, newMine], tagT));
  ok(
    a.execute(
      convertToSearch,
      { parent: a.system.home, node: standalone },
      [{ type: "supertag", tag: tagT }],
      "Standalone",
    ),
  );

  const b = Workspace.open(a.snapshot(), 2n);
  t.after(() => b.close());

  // 1a. Normal-outline reference to `urgent` survives A's view-switch Undo.
  ok(a.execute(setViewType, proj1, "table"));
  const copy1 = a.readOutline(inst1).rows[0]!.node as NodeId;
  exchange(a, b);
  ok(b.execute(appendSearchClause, copy1, { type: "text", text: "mine" }));
  exchange(a, b);
  ok(a.undo());
  exchange(a, b);
  const reopen1 = Workspace.open(a.snapshot(), 3n);
  t.after(() => reopen1.close());
  for (const w of [a, b, reopen1]) {
    equal(w.readNodeView(copy1).config.viewType, "outline");
    deepStrictEqual(
      w.readLiveSearch(copy1)?.matches.map((m) => m.node),
      [urgentMine],
    );
    ok(!w.readLiveSearch(copy1)!.matches.some((m) => m.node === plainMine));
  }

  // 2. Unmaterialized instance first `setSearchExpression(old -> new)`, B appends `mine`, A undoes -> `old AND mine`.
  ok(a.execute(setSearchExpression, projUnmat, [{ type: "text", text: "new" }]));
  const copyUnmat = a.readOutline(instUnmat).rows[0]!.node as NodeId;
  exchange(a, b);
  ok(b.execute(appendSearchClause, copyUnmat, { type: "text", text: "mine" }));
  exchange(a, b);
  ok(a.undo());
  exchange(a, b);
  const reopen2 = Workspace.open(a.snapshot(), 4n);
  t.after(() => reopen2.close());
  for (const w of [a, b, reopen2]) {
    const expr = w.readSearchExpressionContainer(copyUnmat) as NodeId;
    deepStrictEqual(
      new Set(w.readOutline(expr).rows.map((r) => r.name.map((run) => run.text).join(""))),
      new Set(["old", "mine"]),
    );
    deepStrictEqual(
      w.readLiveSearch(copyUnmat)?.matches.map((m) => m.node),
      [oldMine],
    );
  }

  // 3. Already-materialized instance `setSearchExpression(old -> new)`, B appends `mine`, A undoes -> `old AND mine`.
  ok(a.execute(setSearchExpression, copyMat, [{ type: "text", text: "new" }]));
  exchange(a, b);
  ok(b.execute(appendSearchClause, copyMat, { type: "text", text: "mine" }));
  exchange(a, b);
  ok(a.undo());
  exchange(a, b);
  const reopen3 = Workspace.open(a.snapshot(), 5n);
  t.after(() => reopen3.close());
  for (const w of [a, b, reopen3]) {
    const expr = w.readSearchExpressionContainer(copyMat) as NodeId;
    deepStrictEqual(
      new Set(w.readOutline(expr).rows.map((r) => r.name.map((run) => run.text).join(""))),
      new Set(["old", "mine"]),
    );
    deepStrictEqual(
      w.readLiveSearch(copyMat)?.matches.map((m) => m.node),
      [oldMine],
    );
  }

  // 4. Independent clause addition on an existing search undoes cleanly even while B concurrently appends `mine`.
  ok(a.execute(appendSearchClause, standalone, { type: "text", text: "old" }));
  exchange(a, b);
  ok(b.execute(appendSearchClause, standalone, { type: "text", text: "mine" }));
  exchange(a, b);
  ok(a.undo());
  exchange(a, b);
  for (const w of [a, b]) {
    deepStrictEqual(new Set(w.readLiveSearch(standalone)?.matches.map((m) => m.node)), new Set([oldMine, newMine]));
  }
});

test("generation matrix: rejected stale clause edit preserves template link, template switch preserves materialized instance, and undone container rejects create", (t) => {
  const w = open(t, 1n);
  const tag = w.execute(createSupertag, "Tpl");
  const tplSearch = named(w, "Query", tag);
  ok(w.execute(convertToSearch, { parent: tag, node: tplSearch }, [{ type: "text", text: "old" }], "Query"));

  const instFollow = named(w, "Follow");
  const instIndep = named(w, "Independent");
  ok(w.execute(addTag, [instFollow, instIndep], tag));

  const projFollow = w.readOutline(instFollow).rows[0]!.node;
  const projIndep = w.readOutline(instIndep).rows[0]!.node;
  const followExpr = w.readSearchExpressionContainer(projFollow)!;
  const followClause = w.readOutline(followExpr).rows[0]!.node;
  const indepExpr = w.readSearchExpressionContainer(projIndep)!;
  ok(isProjected(followExpr) && isProjected(followClause) && isProjected(indepExpr));

  // Materialize `instIndep` first and confirm its `readStableId` matches the live container.
  ok(w.execute(setViewType, projIndep, "table"));
  const indepCopy = w.readOutline(instIndep).rows[0]!.node as NodeId;
  const indepLiveExpr = w.readSearchExpressionContainer(indepCopy) as NodeId;
  equal(w.readStableId(indepExpr), indepLiveExpr);

  // Switch ONLY the template from "old" to "new".
  ok(w.execute(convertToPlainNode, tplSearch));
  ok(w.execute(convertToSearch, { parent: tag, node: tplSearch }, [{ type: "text", text: "new" }], "Query"));

  // 1. Unmaterialized instance: editing stale `followClause` returns undefined, zero version advance, stays projected.
  const beforeStaleEdit = w.version();
  equal(w.execute(editText, followClause, [{ insert: "!" }]), undefined);
  deepStrictEqual(w.version(), beforeStaleEdit);
  ok(isProjected(w.readOutline(instFollow).rows[0]!.node));

  // Template updates to "latest" -> `instFollow` still follows template and sees "latest"!
  ok(w.execute(setSearchExpression, tplSearch, [{ type: "text", text: "latest" }]));
  const latestFollowExpr = w.readSearchExpressionContainer(w.readOutline(instFollow).rows[0]!.node)!;
  deepStrictEqual(
    w.readOutline(latestFollowExpr).rows.map((r) => r.name.map((run) => run.text).join("")),
    ["latest"],
  );

  // 2. Already-materialized `instIndep`: template re-activation never breaks `indepExpr`'s `readStableId` or writes.
  equal(w.readStableId(indepExpr), indepLiveExpr);
  deepStrictEqual(
    w.readOutline(indepExpr).rows.map((r) => r.name.map((run) => run.text).join("")),
    ["old"],
  );
  const added = w.execute(create, indepExpr);
  ok(added);
  equal(w.readOutline(indepLiveExpr).rows.length, 2);

  // 3. Direct container ID + Undo of `convertToSearch`: `create(directContainer)` refuses without reviving via `makeReal`.
  const directNode = named(w, "Direct");
  ok(w.execute(convertToSearch, { parent: w.system.home, node: directNode }, [{ type: "text", text: "x" }], "Direct"));
  const directContainer = w.readSearchExpressionContainer(directNode) as NodeId;
  ok(w.undo());
  equal(w.readSearchExpressionContainer(directNode), undefined);
  const beforeUndoneCreate = w.version();
  equal(w.execute(create, directContainer), undefined);
  deepStrictEqual(w.version(), beforeUndoneCreate);
  equal(w.readOutline(directContainer).rows.length, 0);
});
