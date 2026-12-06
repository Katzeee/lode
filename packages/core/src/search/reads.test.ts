// Purpose: Guards reference-aligned search conversion, unnamed/contextual/cross-workspace queries, causal edits, and concurrent Supertag role convergence.

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addTag,
  convertToPlainNode,
  convertToSearch,
  convertToSupertag,
  create,
  createSupertag,
  editText,
  insertReference,
  isProjected,
  linkWorkspace,
  NodeSpace,
  removeTag,
  setSearchQuery,
  setViewType,
  unlinkWorkspace,
  Workspace,
  type NodeId,
  type SearchQuery,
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

function withTag(workspace: Workspace, tag: NodeId): SearchQuery {
  return { type: "supertag", tag: { workspace: workspace.id, node: tag } };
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
  deepStrictEqual(w.readLiveSearch(node)?.query, query);
  equal(w.readOutline(folder).rows.find((row) => row.node === node)?.link, "reference");

  ok(w.undo());
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === node)?.kind, undefined);
  equal(w.readLiveSearch(node), undefined);
  equal(w.readOutline(folder).rows.find((row) => row.node === node)?.link, "reference");

  ok(w.redo());
  equal(w.readOutline(w.system.home).rows.find((row) => row.node === node)?.kind, "search");
  deepStrictEqual(w.readLiveSearch(node)?.query, query);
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
  deepStrictEqual(w.readLiveSearch(urlNode)?.query, query);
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

  const hits = w.readLiveSearch(search)?.matches.map((m) => m.target.node) ?? [];
  ok(hits.includes(namedHit), "named direct instance matches");
  ok(hits.includes(extendedHit), "named extended instance matches");
  ok(!hits.includes(unnamedNode), "unnamed node excluded by JS nameOrComputedName gate");
  ok(!hits.includes(childTag), "extending supertag definition is not itself a result");

  // Naming the node makes it appear immediately.
  ok(w.execute(editText, unnamedNode, [{ insert: "Named later" }]));
  ok((w.readLiveSearch(search)?.matches.map((m) => m.target.node) ?? []).includes(unnamedNode));

  // Renaming the supertag preserves query identity.
  ok(w.execute(editText, parent, [{ retain: 4 }, { insert: " Stream" }]));
  const hitsAfterRename = w.readLiveSearch(search)?.matches.map((m) => m.target.node) ?? [];
  equal(hitsAfterRename.length, 3);
});

test("a projected template search evaluates relative to each instance context without materializing", (t) => {
  const w = open(t);
  const project = w.execute(createSupertag, "Project");
  const task = w.execute(createSupertag, "Task");
  const templateSearch = named(w, "Project tasks", project);
  const query: SearchQuery = {
    type: "and",
    clauses: [withTag(w, task), { type: "ownedBy", owner: "context" }],
  };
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
    w.readLiveSearch(alphaProjected)?.matches.map((m) => m.target.node),
    [alphaTask],
  );
  deepStrictEqual(
    w.readLiveSearch(betaProjected)?.matches.map((m) => m.target.node),
    [betaTask],
  );

  // Editing the projected query forks only Alpha's copy; Beta and template stay unchanged.
  ok(w.execute(setSearchQuery, alphaProjected, withTag(w, task)));
  const alphaCopy = w.readOutline(alpha).rows[0]!.node;
  equal(isProjected(alphaCopy), false);
  equal(w.readLiveSearch(alphaCopy)?.matches.length, 3);
  deepStrictEqual(
    w.readLiveSearch(betaProjected)?.matches.map((m) => m.target.node),
    [betaTask],
  );
});

test("concurrent query edits resolve causally so multiple serial edits do not outrank a concurrent peer", (t) => {
  const a = open(t, 2n);
  const node = named(a, "Saved search");
  const tag1 = a.execute(createSupertag, "Tag1");
  const tag2 = a.execute(createSupertag, "Tag2");
  const tag3 = a.execute(createSupertag, "Tag3");
  equal(a.execute(convertToSearch, { parent: a.system.home, node }, withTag(a, tag1), "Search"), node);

  const b = Workspace.open(a.snapshot(), 1n);
  t.after(() => b.close());

  // Peer 2 makes two serial edits; peer 1 makes one concurrent edit.
  ok(a.execute(setSearchQuery, node, withTag(a, tag2)));
  ok(a.execute(setSearchQuery, node, withTag(a, tag3)));
  ok(b.execute(setSearchQuery, node, withTag(b, tag2)));

  exchange(a, b);
  // Smaller peer (1n) wins on the concurrent frontier despite peer 2 having two serial edits.
  deepStrictEqual(a.readLiveSearch(node)?.query, withTag(a, tag2));
  deepStrictEqual(b.readLiveSearch(node)?.query, withTag(b, tag2));

  // Undoing peer 1 exposes peer 2's surviving edit cleanly.
  ok(b.undo());
  exchange(a, b);
  deepStrictEqual(a.readLiveSearch(node)?.query, withTag(a, tag3));
  deepStrictEqual(b.readLiveSearch(node)?.query, withTag(b, tag3));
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
          deepStrictEqual(reopened.readLiveSearch(node)?.query, granted ? undefined : query);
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

test("NodeSpace evaluates searches across linked workspaces and excludes mounted unlinked workspaces", (t) => {
  const a = open(t, 1n);
  const b = open(t, 2n);
  const c = open(t, 3n);
  const space = new NodeSpace(a);
  space.mount(b);
  space.mount(c);

  const topic = a.execute(createSupertag, "Topic");
  const topicRef = { workspace: a.id, node: topic };
  const aLocal = named(a, "Local in A");
  const bItem = named(b, "Original in B");
  const cItem = named(c, "Original in C");

  ok(space.addTag(a.id, [aLocal], topicRef));
  ok(space.addTag(b.id, [bItem], topicRef));
  ok(space.addTag(c.id, [cItem], topicRef));

  // Link B from A, leaving C mounted but unlinked.
  ok(a.execute(linkWorkspace, b.id));
  deepStrictEqual(a.readLinkedWorkspaces(), [b.id]);

  const homepage = a.readSupertagHomepage(topic);
  ok(homepage);
  const defaultSearch = homepage.entries[0]!.node;

  const hits = space.readLiveSearch(a.id, defaultSearch)?.matches.map((m) => m.target) ?? [];
  equal(hits.length, 2);
  ok(hits.some((ref) => ref.workspace === a.id && ref.node === aLocal));
  ok(hits.some((ref) => ref.workspace === b.id && ref.node === bItem));
  ok(!hits.some((ref) => ref.workspace === c.id && ref.node === cItem), "unlinked workspace C must be excluded");

  // Editing the cross-workspace match writes back to B's original node.
  const bHit = hits.find((ref) => ref.workspace === b.id)!;
  ok(space.workspace(bHit.workspace)!.execute(editText, bHit.node, [{ retain: 13 }, { insert: " (edited)" }]));
  equal(
    b
      .readNodeHeader(bItem)
      .name.map((r) => r.text)
      .join(""),
    "Original in B (edited)",
  );

  // Unlinking B removes B's matches from A's default search scope; Undo restores them.
  ok(a.execute(unlinkWorkspace, b.id));
  deepStrictEqual(
    space.readLiveSearch(a.id, defaultSearch)?.matches.map((m) => m.target),
    [{ workspace: a.id, node: aLocal }],
  );
  ok(a.undo());
  equal(space.readLiveSearch(a.id, defaultSearch)?.matches.length, 2);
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
    deepStrictEqual(w.readLiveSearch(node)?.query, query);
    deepStrictEqual(
      w.readNodeHeader(node).tags.map((tag) => tag.node),
      [topic],
    );
  }
});

test("cross-workspace tags appear in NodeSpace headers, clear on convertToPlainNode, and leave A's homepage search", (t) => {
  const a = open(t, 1n);
  const b = open(t, 2n);
  const space = new NodeSpace(a);
  space.mount(b);

  const topic = a.execute(createSupertag, "Topic");
  const topicRef = { workspace: a.id, node: topic };
  ok(a.execute(linkWorkspace, b.id));

  const bSearch = named(b, "Cross-tagged search");
  equal(b.execute(convertToSearch, { parent: b.system.home, node: bSearch }, { type: "empty" }, "Search"), bSearch);
  ok(space.addTag(b.id, [bSearch], topicRef));

  const defaultSearch = a.readSupertagHomepage(topic)!.entries[0]!.node;
  deepStrictEqual(b.readTagReferences(bSearch), [topicRef]);
  deepStrictEqual(
    space.readNodeHeader(b.id, bSearch)?.tags.map((tag) => tag.target),
    [topicRef],
  );
  deepStrictEqual(
    space.readLiveSearch(a.id, defaultSearch)?.matches.map((m) => m.target),
    [{ workspace: b.id, node: bSearch }],
  );

  // Converting B's search node to plain clears the foreign tag from header, refs, and A's search.
  ok(b.execute(convertToPlainNode, bSearch));
  deepStrictEqual(b.readTagReferences(bSearch), []);
  deepStrictEqual(space.readNodeHeader(b.id, bSearch)?.tags, []);
  deepStrictEqual(space.readLiveSearch(a.id, defaultSearch)?.matches, []);

  // Undo restores the foreign tag across header, refs, and A's search.
  ok(b.undo());
  deepStrictEqual(b.readTagReferences(bSearch), [topicRef]);
  deepStrictEqual(
    space.readNodeHeader(b.id, bSearch)?.tags.map((tag) => tag.target),
    [topicRef],
  );
  deepStrictEqual(
    space.readLiveSearch(a.id, defaultSearch)?.matches.map((m) => m.target),
    [{ workspace: b.id, node: bSearch }],
  );
});

test("explicit search context workspace determines default workspace scope per reference Rh", (t) => {
  const a = open(t, 1n);
  const b = open(t, 2n);
  const space = new NodeSpace(a);
  space.mount(b);

  // Search lives in A; A has NOT linked B.
  const searchInA = named(a, "Contextual children");
  equal(
    a.execute(
      convertToSearch,
      { parent: a.system.home, node: searchInA },
      { type: "ownedBy", owner: "context" },
      "Search",
    ),
    searchInA,
  );
  const bParent = named(b, "B Folder");
  const bChild = named(b, "B Child", bParent);

  // Passing B's parent as explicit context evaluates in B's workspace scope without A linking B.
  deepStrictEqual(
    space
      .readLiveSearch(a.id, searchInA, { context: { workspace: b.id, node: bParent } })
      ?.matches.map((m) => m.target),
    [{ workspace: b.id, node: bChild }],
  );
  deepStrictEqual(
    space
      .readViewItems(a.id, searchInA, undefined, { context: { workspace: b.id, node: bParent } })
      ?.items.map((i) => i.target),
    [{ workspace: b.id, node: bChild }],
  );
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
  deepStrictEqual(a.readTagReferences(node), [
    { workspace: a.id, node: freshTag },
    { workspace: a.id, node: oldTag },
  ]);
});

test("projected template row preserves cross-workspace foreign tag before and after materialization", (t) => {
  const a = open(t, 1n);
  const b = open(t, 2n);
  const space = new NodeSpace(a);
  space.mount(b);
  ok(a.execute(linkWorkspace, b.id));

  const topic = a.execute(createSupertag, "Topic");
  const topicRef = { workspace: a.id, node: topic };
  const defaultSearch = a.readSupertagHomepage(topic)!.entries[0]!.node;

  const localTag = b.execute(createSupertag, "LocalTag");
  const localRef = { workspace: b.id, node: localTag };
  const container = b.execute(createSupertag, "Container");
  const templateRow = named(b, "Template item", container);
  ok(b.execute(addTag, [templateRow], localTag));
  ok(space.addTag(b.id, [templateRow], topicRef));
  const foreignFirstRow = named(b, "Foreign first", container);
  ok(space.addTag(b.id, [foreignFirstRow], topicRef));
  ok(b.execute(addTag, [foreignFirstRow], localTag));

  const instA = named(b, "Instance A");
  const instB = named(b, "Instance B");
  ok(b.execute(addTag, [instA, instB], container));

  const projA = b.readOutline(instA).rows[0]!.node;
  const projForeignFirst = b.readOutline(instA).rows[1]!.node;
  const projB = b.readOutline(instB).rows[0]!.node;
  ok(isProjected(projA));
  ok(isProjected(projForeignFirst));
  ok(isProjected(projB));

  // Projected template rows expose local + foreign tags in exact order across readTagReferences and NodeSpace.readNodeHeader.
  deepStrictEqual(b.readTagReferences(projA), [localRef, topicRef]);
  deepStrictEqual(
    space.readNodeHeader(b.id, projA)?.tags.map((tag) => tag.target),
    [localRef, topicRef],
  );
  deepStrictEqual(b.readTagReferences(projForeignFirst), [topicRef, localRef]);
  deepStrictEqual(
    space.readNodeHeader(b.id, projForeignFirst)?.tags.map((tag) => tag.target),
    [topicRef, localRef],
  );

  // Refused foreign tag add (already held) or remove (not held) on a projected row makes no copy.
  const otherTopic = a.execute(createSupertag, "OtherTopic");
  equal(space.addTag(b.id, [projA], topicRef), false);
  equal(space.removeTag(b.id, [projA], { workspace: a.id, node: otherTopic }), false);
  ok(isProjected(b.readOutline(instA).rows[0]!.node));

  // Materializing via ordinary text edits preserves both tag orders and indexes copies in A's search.
  ok(b.execute(editText, projA, [{ insert: " edited" }]));
  ok(b.execute(editText, projForeignFirst, [{ insert: " edited" }]));
  const copyA = b.readOutline(instA).rows[0]!.node;
  const copyForeignFirst = b.readOutline(instA).rows[1]!.node;
  equal(isProjected(copyA), false);
  equal(isProjected(copyForeignFirst), false);
  deepStrictEqual(b.readTagReferences(copyA), [localRef, topicRef]);
  deepStrictEqual(
    space.readNodeHeader(b.id, copyA)?.tags.map((tag) => tag.target),
    [localRef, topicRef],
  );
  deepStrictEqual(b.readTagReferences(copyForeignFirst), [topicRef, localRef]);
  deepStrictEqual(
    space.readNodeHeader(b.id, copyForeignFirst)?.tags.map((tag) => tag.target),
    [topicRef, localRef],
  );
  ok(
    space
      .readLiveSearch(a.id, defaultSearch)
      ?.matches.some((m) => m.target.workspace === b.id && m.target.node === copyA),
  );
  ok(
    space
      .readLiveSearch(a.id, defaultSearch)
      ?.matches.some((m) => m.target.workspace === b.id && m.target.node === copyForeignFirst),
  );

  // Removing container invalidates stale projB for readTagReferences and NodeSpace.readNodeHeader tags.
  ok(b.execute(removeTag, [instB], container));
  deepStrictEqual(b.readTagReferences(projB), []);
  deepStrictEqual(space.readNodeHeader(b.id, projB)?.tags, []);
});

test("removing a local tag keeps co-located cross-workspace tags in both orders, and removing the foreign tag detaches cleanly", (t) => {
  const a = open(t, 1n);
  const b = open(t, 2n);
  const space = new NodeSpace(a);
  space.mount(b);
  ok(a.execute(linkWorkspace, b.id));

  const topic = a.execute(createSupertag, "Topic");
  const topicRef = { workspace: a.id, node: topic };
  const defaultSearch = a.readSupertagHomepage(topic)!.entries[0]!.node;
  const localTag = b.execute(createSupertag, "Local");
  const localRef = { workspace: b.id, node: localTag };

  const localFirst = named(b, "Local then foreign");
  ok(b.execute(addTag, [localFirst], localTag));
  ok(space.addTag(b.id, [localFirst], topicRef));

  const foreignFirst = named(b, "Foreign then local");
  ok(space.addTag(b.id, [foreignFirst], topicRef));
  ok(b.execute(addTag, [foreignFirst], localTag));

  deepStrictEqual(
    space.readNodeHeader(b.id, localFirst)?.tags.map((tag) => tag.target),
    [localRef, topicRef],
  );
  deepStrictEqual(
    space.readNodeHeader(b.id, foreignFirst)?.tags.map((tag) => tag.target),
    [topicRef, localRef],
  );

  for (const row of [localFirst, foreignFirst]) {
    ok(b.execute(removeTag, [row], localTag));
    deepStrictEqual(b.readTagReferences(row), [topicRef]);
    deepStrictEqual(
      space.readNodeHeader(b.id, row)?.tags.map((tag) => tag.target),
      [topicRef],
    );
    ok(
      space
        .readLiveSearch(a.id, defaultSearch)
        ?.matches.some((m) => m.target.workspace === b.id && m.target.node === row),
    );
  }

  // Undo restores the removed local tag; removing the last remaining foreign tag clears it cleanly with Undo.
  ok(b.undo());
  deepStrictEqual(b.readTagReferences(foreignFirst), [topicRef, localRef]);
  ok(b.redo());
  deepStrictEqual(b.readTagReferences(foreignFirst), [topicRef]);

  ok(space.removeTag(b.id, [foreignFirst], topicRef));
  deepStrictEqual(b.readTagReferences(foreignFirst), []);
  deepStrictEqual(space.readNodeHeader(b.id, foreignFirst)?.tags, []);
  equal(
    space
      .readLiveSearch(a.id, defaultSearch)
      ?.matches.some((m) => m.target.workspace === b.id && m.target.node === foreignFirst),
    false,
  );
  ok(b.undo());
  deepStrictEqual(b.readTagReferences(foreignFirst), [topicRef]);
});

test("concurrent removal of the last foreign or local tag preserves a peer's concurrent tag addition across sync and Undo", (t) => {
  const a = open(t, 1n);
  const b1 = open(t, 2n);
  const topic = a.execute(createSupertag, "Topic");
  const topicRef = { workspace: a.id, node: topic };
  const localTag = b1.execute(createSupertag, "Local");
  const localRef = { workspace: b1.id, node: localTag };
  const row = named(b1, "Concurrent row");

  const space1 = new NodeSpace(a);
  space1.mount(b1);
  ok(a.execute(linkWorkspace, b1.id));
  ok(space1.addTag(b1.id, [row], topicRef));

  // Fork b2 while row only carries Foreign; b1 removes Foreign offline while b2 adds Local offline.
  const b2 = Workspace.open(b1.snapshot(), 3n);
  t.after(() => b2.close());
  const space2 = new NodeSpace(a);
  space2.mount(b2);

  ok(space1.removeTag(b1.id, [row], topicRef));
  ok(b2.execute(addTag, [row], localTag));
  exchange(b1, b2);

  // Local survives on both replicas, and Undo of Foreign removal restores [Foreign, Local] in order.
  deepStrictEqual(b1.readTagReferences(row), [localRef]);
  deepStrictEqual(b2.readTagReferences(row), [localRef]);
  deepStrictEqual(
    space1.readNodeHeader(b1.id, row)?.tags.map((tag) => tag.target),
    [localRef],
  );
  ok(b1.undo());
  exchange(b1, b2);
  deepStrictEqual(b1.readTagReferences(row), [topicRef, localRef]);
  deepStrictEqual(b2.readTagReferences(row), [topicRef, localRef]);
  ok(b1.redo());
  exchange(b1, b2);
  deepStrictEqual(b1.readTagReferences(row), [localRef]);

  // Symmetric check: row now only carries Local; b1 removes Local offline while b2 re-adds Foreign offline.
  ok(b1.execute(removeTag, [row], localTag));
  ok(space2.addTag(b2.id, [row], topicRef));
  exchange(b1, b2);
  deepStrictEqual(b1.readTagReferences(row), [topicRef]);
  deepStrictEqual(b2.readTagReferences(row), [topicRef]);
  deepStrictEqual(
    space1.readNodeHeader(b1.id, row)?.tags.map((tag) => tag.target),
    [topicRef],
  );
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
