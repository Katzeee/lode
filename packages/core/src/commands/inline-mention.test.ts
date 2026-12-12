// Purpose: Guards atomic `@` / `[[` inline mention completion across mid-line insertion, whole-line plain-ref conversion, Library reuse, contextual alias, Undo/Redo, refusal safety, and 2-replica CRDT convergence.

import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  completeInlineMention,
  create,
  createAndApplyTag,
  createTuple,
  deleteOccurrence,
  deleteText,
  editText,
  insertReference,
  isProjected,
  move,
  removeTag,
  setAlias,
  setShowCheckbox,
  setViewType,
  unlink,
  Workspace,
} from "../index.ts";
import { ANCHOR } from "../store/text.ts";

function named(workspace: Workspace, parent: Workspace["system"]["home"], text: string) {
  const node = workspace.execute(create, parent)!;
  if (text !== "") {
    workspace.execute(editText, node, [{ insert: text }]);
  }
  return node;
}

test("mid-line @query replaces only the trigger range with an inline mention and Undo/Redo restores exact text", () => {
  const w = Workspace.create(1n);
  try {
    const { home } = w.system;
    const alice = named(w, home, "Alice");
    const host = named(w, home, "Meet @Al tomorrow");

    const result = w.execute(
      completeInlineMention,
      { host, parent: home, start: 5, end: 8, expectedText: "@Al" },
      { kind: "existing", node: alice },
      { query: "Al" },
    );
    deepStrictEqual(result, { kind: "inline", host, target: alice, caret: 6 });
    deepStrictEqual(w.readNodeHeader(host).name, [
      { text: "Meet " },
      { text: ANCHOR, ref: alice, caption: "Alice" },
      { text: " tomorrow" },
    ]);
    equal(w.readOutline(home).rows.find((row) => row.node === alice)?.link, "original");

    ok(w.undo());
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "Meet @Al tomorrow" }]);
    ok(w.redo());
    deepStrictEqual(w.readNodeHeader(host).name, [
      { text: "Meet " },
      { text: ANCHOR, ref: alice, caption: "Alice" },
      { text: " tomorrow" },
    ]);
  } finally {
    w.close();
  }
});

test("mid-line Create puts the new node at the end of Library so deleting or unlinking the mention keeps it alive, and Undo removes both", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library, trash } = w.system;
    const firstLib = named(w, library, "Existing");
    const host = named(w, home, "See @New Concept later");

    const result = w.execute(
      completeInlineMention,
      { host, parent: home, start: 4, end: 16, expectedText: "@New Concept" },
      { kind: "create", name: "New Concept" },
      { query: "New Concept" },
    );
    ok(result?.kind === "inline");
    const created = result.target;
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => row.node),
      [firstLib, created],
    );
    deepStrictEqual(w.readNodeHeader(created).name, [{ text: "New Concept" }]);
    deepStrictEqual(w.readNodeHeader(host).name, [
      { text: "See " },
      { text: ANCHOR, ref: created, caption: "New Concept" },
      { text: " later" },
    ]);

    // Deleting the mention does not trash the Library-owned node.
    ok(w.execute(deleteText, { host, start: 4, end: 5 }));
    equal(w.canNavigateTo(created), true);
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => row.node),
      [firstLib, created],
    );
    equal(
      w.readOutline(trash).rows.some((row) => row.node === created),
      false,
    );

    // Undo deletion, then unlink: target still stays alive in Library.
    ok(w.undo());
    ok(w.execute(unlink, { host, start: 4, end: 5 }));
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "See New Concept later" }]);
    equal(w.canNavigateTo(created), true);
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => row.node),
      [firstLib, created],
    );

    // Undo unlink, then Undo completeInlineMention: restores text and removes created node from Library.
    ok(w.undo());
    ok(w.undo());
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "See @New Concept later" }]);
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => row.node),
      [firstLib],
    );
    ok(w.redo());
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => row.node),
      [firstLib, created],
    );
  } finally {
    w.close();
  }
});

test("whole-line @query and [[query selecting an existing node replace the row in place with a plain reference and preserve target owner", () => {
  for (const prefix of ["@", "[["] as const) {
    const w = Workspace.create(1n);
    try {
      const { home, library, trash } = w.system;
      const alice = named(w, library, "Alice");
      const before = named(w, home, "Before");
      const host = named(w, home, `${prefix}Al`);
      const after = named(w, home, "After");

      const result = w.execute(
        completeInlineMention,
        { host, parent: home, start: 0, end: prefix.length + 2, expectedText: `${prefix}Al` },
        { kind: "existing", node: alice },
        { query: "Al" },
      );
      deepStrictEqual(result, { kind: "plainRef", parent: home, node: alice, reused: false });
      deepStrictEqual(
        w.readOutline(home).rows.map((row) => [row.node, row.link]),
        [
          [before, "original"],
          [alice, "reference"],
          [after, "original"],
        ],
      );
      deepStrictEqual(
        w.readOutline(library).rows.map((row) => [row.node, row.link]),
        [[alice, "original"]],
      );
      equal(w.readOutline(trash).rows[0]?.node, host);

      ok(w.undo());
      deepStrictEqual(
        w.readOutline(home).rows.map((row) => [row.node, row.link]),
        [
          [before, "original"],
          [host, "original"],
          [after, "original"],
        ],
      );
      deepStrictEqual(w.readNodeHeader(host).name, [{ text: `${prefix}Al` }]);
      ok(w.redo());
      deepStrictEqual(
        w.readOutline(home).rows.map((row) => [row.node, row.link]),
        [
          [before, "original"],
          [alice, "reference"],
          [after, "original"],
        ],
      );
    } finally {
      w.close();
    }
  }
});

test("whole-line Create reuses the same node ID in Library, leaves a plain reference at the original slot, and Undo leaves Trash clean", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library, trash } = w.system;
    const before = named(w, home, "Before");
    const host = named(w, home, "@Fresh Idea");
    const after = named(w, home, "After");

    const result = w.execute(
      completeInlineMention,
      { host, parent: home, start: 0, end: 11, expectedText: "@Fresh Idea" },
      { kind: "create", name: "Fresh Idea" },
      { query: "Fresh Idea" },
    );
    deepStrictEqual(result, { kind: "plainRef", parent: home, node: host, reused: true });
    deepStrictEqual(
      w.readOutline(home).rows.map((row) => [row.node, row.link]),
      [
        [before, "original"],
        [host, "reference"],
        [after, "original"],
      ],
    );
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => [row.node, row.link]),
      [[host, "original"]],
    );
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "Fresh Idea" }]);
    deepStrictEqual(w.readOutline(trash).rows, []);

    ok(w.undo());
    deepStrictEqual(
      w.readOutline(home).rows.map((row) => [row.node, row.link]),
      [
        [before, "original"],
        [host, "original"],
        [after, "original"],
      ],
    );
    deepStrictEqual(w.readOutline(library).rows, []);
    deepStrictEqual(w.readOutline(trash).rows, []);
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "@Fresh Idea" }]);

    ok(w.redo());
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => [row.node, row.link]),
      [[host, "original"]],
    );
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "Fresh Idea" }]);
  } finally {
    w.close();
  }
});

test("whole-line completion falls back to inline when parent already lists target, forceInline is set, parent is Library, or host is non-simple", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library } = w.system;
    const alice = named(w, home, "Alice");

    // 1. Parent already lists target -> inline mention.
    const dupHost = named(w, home, "@Al");
    const dupRes = w.execute(
      completeInlineMention,
      { host: dupHost, parent: home, start: 0, end: 3, expectedText: "@Al" },
      { kind: "existing", node: alice },
      { query: "Al" },
    );
    deepStrictEqual(dupRes, { kind: "inline", host: dupHost, target: alice, caret: 1 });

    // 2. forceInline (Shift+Enter) -> inline mention.
    const box = named(w, home, "Box");
    const shiftHost = named(w, box, "@Al");
    const shiftRes = w.execute(
      completeInlineMention,
      { host: shiftHost, parent: box, start: 0, end: 3, expectedText: "@Al" },
      { kind: "existing", node: alice },
      { query: "Al", forceInline: true },
    );
    deepStrictEqual(shiftRes, { kind: "inline", host: shiftHost, target: alice, caret: 1 });

    // 3. Host with children, tag, or custom view -> inline mention.
    const withChild = named(w, box, "@Al");
    named(w, withChild, "Child");
    deepStrictEqual(
      w.execute(
        completeInlineMention,
        { host: withChild, parent: box, start: 0, end: 3, expectedText: "@Al" },
        { kind: "existing", node: alice },
        { query: "Al" },
      ),
      { kind: "inline", host: withChild, target: alice, caret: 1 },
    );

    const tagged = named(w, box, "@Al");
    w.execute(createAndApplyTag, [tagged], "Note");
    deepStrictEqual(
      w.execute(
        completeInlineMention,
        { host: tagged, parent: box, start: 0, end: 3, expectedText: "@Al" },
        { kind: "existing", node: alice },
        { query: "Al" },
      ),
      { kind: "inline", host: tagged, target: alice, caret: 1 },
    );

    const tableRow = named(w, box, "@Al");
    w.execute(setViewType, tableRow, "table");
    deepStrictEqual(
      w.execute(
        completeInlineMention,
        { host: tableRow, parent: box, start: 0, end: 3, expectedText: "@Al" },
        { kind: "existing", node: alice },
        { query: "Al" },
      ),
      { kind: "inline", host: tableRow, target: alice, caret: 1 },
    );

    // 4. Whole-line Create inside Library itself cannot reuse in Library -> creates a new Library node and inserts inline.
    const libRow = named(w, library, "@Nested");
    const libRes = w.execute(
      completeInlineMention,
      { host: libRow, parent: library, start: 0, end: 7, expectedText: "@Nested" },
      { kind: "create", name: "Nested" },
      { query: "Nested" },
    );
    ok(libRes?.kind === "inline" && libRes.host === libRow && libRes.target !== libRow);
    ok(w.readOutline(library).rows.some((row) => row.node === libRes.target));
  } finally {
    w.close();
  }
});

test("intentional difference from the reference system: a checkbox line or reference row stays inline instead of silently dropping checkbox or mutating the original", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library } = w.system;
    const alice = named(w, library, "Alice");
    const box = named(w, home, "Box");

    // Checkbox line stays inline so its checkbox is never discarded.
    const todo = named(w, box, "@Al");
    w.execute(setShowCheckbox, todo, true);
    const todoRes = w.execute(
      completeInlineMention,
      { host: todo, parent: box, start: 0, end: 3, expectedText: "@Al" },
      { kind: "existing", node: alice },
      { query: "Al" },
    );
    deepStrictEqual(todoRes, { kind: "inline", host: todo, target: alice, caret: 1 });
    equal(w.readDoneState(todo).showCheckbox, true);

    // Reference row under `box` stays inline so the referenced node's own name gets the mention instead of staying `@Al`.
    const orig = named(w, home, "@Al");
    w.execute(insertReference, { workspace: w.id, node: orig }, { kind: "insert", parent: box });
    const refRes = w.execute(
      completeInlineMention,
      { host: orig, parent: box, start: 0, end: 3, expectedText: "@Al" },
      { kind: "existing", node: alice },
      { query: "Al" },
    );
    deepStrictEqual(refRes, { kind: "inline", host: orig, target: alice, caret: 1 });
    deepStrictEqual(w.readNodeHeader(orig).name, [{ text: ANCHOR, ref: alice, caption: "Alice" }]);
  } finally {
    w.close();
  }
});

test("selection @ with aliasText replaces selection with an inline mention and sets a contextual alias in one Undo step", () => {
  const w = Workspace.create(1n);
  try {
    const { home } = w.system;
    const alice = named(w, home, "Alice");
    const host = named(w, home, "Meet Alice Smith tomorrow");

    const result = w.execute(
      completeInlineMention,
      { host, parent: home, start: 5, end: 16, expectedText: "Alice Smith" },
      { kind: "existing", node: alice },
      { aliasText: "Alice Smith" },
    );
    deepStrictEqual(result, { kind: "inline", host, target: alice, caret: 6 });
    deepStrictEqual(w.readNodeHeader(host).name, [
      { text: "Meet " },
      { text: ANCHOR, ref: alice, caption: "Alice Smith" },
      { text: " tomorrow" },
    ]);
    deepStrictEqual(w.readNodeHeader(alice).name, [{ text: "Alice" }]);

    ok(w.undo());
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "Meet Alice Smith tomorrow" }]);
    const holders = [...w.searchIndexNodes()].filter((id) => w.readNodeHeader(id).kind === "associatedData");
    equal(
      holders.some((id) => w.canNavigateTo(id)),
      false,
    );
  } finally {
    w.close();
  }
});

test("replacing a range covering an existing inline mention cleans up the removed mention's contextual alias", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library } = w.system;
    const alice = named(w, library, "Alice");
    const bob = named(w, library, "Bob");
    const host = named(w, home, "Meet Alice Smith");

    ok(
      w.execute(
        completeInlineMention,
        { host, parent: home, start: 5, end: 16, expectedText: "Alice Smith" },
        { kind: "existing", node: alice },
        { aliasText: "Alice Smith" },
      ),
    );
    // Replace the Alice mention anchor at index 5..6 with Bob.
    const res = w.execute(
      completeInlineMention,
      { host, parent: home, start: 5, end: 6, expectedText: ANCHOR },
      { kind: "existing", node: bob },
    );
    deepStrictEqual(res, { kind: "inline", host, target: bob, caret: 6 });
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "Meet " }, { text: ANCHOR, ref: bob, caption: "Bob" }]);
    // Alice stays alive in Library (not owned by host), and its old alias holder was dissociated & trashed.
    equal(w.canNavigateTo(alice), true);
    ok(w.undo());
    deepStrictEqual(w.readNodeHeader(host).name, [
      { text: "Meet " },
      { text: ANCHOR, ref: alice, caption: "Alice Smith" },
    ]);
  } finally {
    w.close();
  }
});

test("invalid targets, non-editable hosts, out-of-bounds ranges, and stale expectedText refuse with zero writes and zero orphan Library nodes", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library, schema, supertag } = w.system;
    const alice = named(w, home, "Alice");
    const host = named(w, home, "Meet @Al");
    const tuple = w.execute(createTuple, home, { name: "Owner" }, "Bob")!;

    const before = w.version();
    // Self-mention
    equal(
      w.execute(
        completeInlineMention,
        { host, start: 5, end: 8, expectedText: "@Al" },
        { kind: "existing", node: host },
      ),
      undefined,
    );
    // System node target
    equal(
      w.execute(
        completeInlineMention,
        { host, start: 5, end: 8, expectedText: "@Al" },
        { kind: "existing", node: supertag },
      ),
      undefined,
    );
    // Non-editable / tuple hosts
    equal(w.canMentionFromText(schema), false);
    equal(w.canMentionFromText(library), false);
    equal(w.canMentionFromText(tuple), false);
    equal(
      w.execute(completeInlineMention, { host: tuple, start: 0, end: 0 }, { kind: "existing", node: alice }),
      undefined,
    );
    // Empty create name
    equal(
      w.execute(
        completeInlineMention,
        { host, start: 5, end: 8, expectedText: "@Al" },
        { kind: "create", name: "   " },
      ),
      undefined,
    );
    // Out-of-bounds and stale expectedText
    equal(w.execute(completeInlineMention, { host, start: 5, end: 99 }, { kind: "create", name: "Orphan" }), undefined);
    equal(
      w.execute(
        completeInlineMention,
        { host, start: 5, end: 8, expectedText: "@Ax" },
        { kind: "create", name: "Orphan" },
      ),
      undefined,
    );

    deepStrictEqual(w.version(), before);
    deepStrictEqual(w.readOutline(library).rows, []);
    deepStrictEqual(w.readNodeHeader(host).name, [{ text: "Meet @Al" }]);
  } finally {
    w.close();
  }
});

test("projected template child materializes for inline mention without dropping its template slot on whole-line @", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library } = w.system;
    const alice = named(w, library, "Alice");
    const instance = named(w, home, "Meeting");
    const tag = w.execute(createAndApplyTag, [instance], "Template")!;
    const slot = named(w, tag, "@Al");

    const projected = w.readOutline(instance).rows[0]!.node;
    ok(isProjected(projected));
    equal(w.canMentionFromText(projected, alice), true);

    const res = w.execute(
      completeInlineMention,
      { host: projected, parent: instance, start: 0, end: 3, expectedText: "@Al" },
      { kind: "existing", node: alice },
      { query: "Al" },
    );
    ok(res?.kind === "inline" && res.target === alice);
    // Slot is filled by materialized copy (1 row, not duplicated by template reappearing).
    equal(w.readOutline(instance).rows.length, 1);
    deepStrictEqual(w.readNodeHeader(res.host).name, [{ text: ANCHOR, ref: alice, caption: "Alice" }]);
    // Template source untouched.
    deepStrictEqual(w.readNodeHeader(slot).name, [{ text: "@Al" }]);

    ok(w.undo());
    equal(w.readOutline(instance).rows.length, 1);
    ok(isProjected(w.readOutline(instance).rows[0]!.node));
  } finally {
    w.close();
  }
});

test("two replicas converge on concurrent Library creates and stale expectedText rejects after remote edit", () => {
  const a = Workspace.create(1n);
  const { home, library } = a.system;
  const hostA = named(a, home, "@Topic");
  const hostShared = named(a, home, "Discuss @Al");
  const alice = named(a, home, "Alice");
  const baseVersion = a.version();
  const b = Workspace.open(a.snapshot(), 2n);
  try {
    const hostB = named(b, home, "@Beta");

    // Replica A reuses hostA in Library; Replica B reuses hostB in Library and edits hostShared.
    const resA = a.execute(
      completeInlineMention,
      { host: hostA, parent: home, start: 0, end: 6, expectedText: "@Topic" },
      { kind: "create", name: "Topic" },
      { query: "Topic" },
    );
    const resB = b.execute(
      completeInlineMention,
      { host: hostB, parent: home, start: 0, end: 5, expectedText: "@Beta" },
      { kind: "create", name: "Beta" },
      { query: "Beta" },
    );
    b.execute(editText, hostShared, [{ retain: 10 }, { delete: 1 }, { insert: "x" }]);
    ok(resA?.kind === "plainRef" && resA.reused);
    ok(resB?.kind === "plainRef" && resB.reused);

    const aUpdates = a.exportUpdates(baseVersion);
    const bUpdates = b.exportUpdates(baseVersion);
    a.importUpdates(bUpdates);
    b.importUpdates(aUpdates);

    // Both replicas converge on identical Library listing and names.
    deepStrictEqual(
      a.readOutline(library).rows.map((r) => [r.node, r.name]),
      b.readOutline(library).rows.map((r) => [r.node, r.name]),
    );
    equal(a.readOutline(library).rows.length, 2);

    // Stale expectedText on hostShared (remote changed @Al -> @Ax) refuses with zero writes.
    const syncedVersion = a.version();
    equal(
      a.execute(
        completeInlineMention,
        { host: hostShared, parent: home, start: 8, end: 11, expectedText: "@Al" },
        { kind: "existing", node: alice },
        { query: "Al" },
      ),
      undefined,
    );
    deepStrictEqual(a.version(), syncedVersion);
  } finally {
    a.close();
    b.close();
  }
});

test("stale completion refuses without writes when the row was remotely deleted, moved, or its ancestor folder was trashed", () => {
  const a = Workspace.create(1n);
  const { home, library } = a.system;
  const deletedRow = named(a, home, "@Alice");
  const movedRow = named(a, home, "@Bob");
  const dest = named(a, home, "Other");
  const folder = named(a, home, "Folder");
  const nestedRow = named(a, folder, "@Carol");
  const standalone = named(a, home, "Title @Dave");
  const baseVersion = a.version();
  const b = Workspace.open(a.snapshot(), 2n);
  try {
    ok(b.execute(deleteOccurrence, { parent: home, node: deletedRow }));
    ok(b.execute(move, { parent: home, node: movedRow }, dest));
    ok(b.execute(deleteOccurrence, { parent: home, node: folder }));
    ok(b.execute(deleteOccurrence, { parent: home, node: standalone }));
    a.importUpdates(b.exportUpdates(baseVersion));

    // Seed redo availability to verify rejected completions never clear Redo or push Undo.
    const scratch = named(a, home, "Temp");
    ok(a.undo());
    equal(a.canRedo(), true);
    const beforeVersion = a.version();

    equal(a.canMentionFromText(deletedRow, undefined, home), false);
    equal(a.canMentionFromText(movedRow, undefined, home), false);
    equal(a.canMentionFromText(nestedRow, undefined, folder), false);
    equal(a.canMentionFromText(standalone), false);

    equal(
      a.execute(
        completeInlineMention,
        { host: deletedRow, parent: home, start: 0, end: 6, expectedText: "@Alice" },
        { kind: "create", name: "Alice" },
        { query: "Alice" },
      ),
      undefined,
    );
    equal(
      a.execute(
        completeInlineMention,
        { host: movedRow, parent: home, start: 0, end: 4, expectedText: "@Bob" },
        { kind: "create", name: "Bob" },
        { query: "Bob" },
      ),
      undefined,
    );
    equal(
      a.execute(
        completeInlineMention,
        { host: nestedRow, parent: folder, start: 0, end: 6, expectedText: "@Carol" },
        { kind: "create", name: "Carol" },
        { query: "Carol" },
      ),
      undefined,
    );
    equal(
      a.execute(
        completeInlineMention,
        { host: standalone, start: 6, end: 11, expectedText: "@Dave" },
        { kind: "create", name: "Dave" },
      ),
      undefined,
    );

    deepStrictEqual(a.version(), beforeVersion);
    deepStrictEqual(a.readOutline(library).rows, []);
    deepStrictEqual(a.readNodeHeader(deletedRow).name, [{ text: "@Alice" }]);
    deepStrictEqual(a.readNodeHeader(movedRow).name, [{ text: "@Bob" }]);
    deepStrictEqual(a.readNodeHeader(nestedRow).name, [{ text: "@Carol" }]);
    deepStrictEqual(a.readNodeHeader(standalone).name, [{ text: "Title @Dave" }]);
    equal(a.canRedo(), true);
    ok(a.redo());
    ok(a.readOutline(home).rows.some((row) => row.node === scratch));
  } finally {
    a.close();
    b.close();
  }
});

test("alias row under a parent is refused for inline mention completion", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library } = w.system;
    const item = named(w, library, "Original");
    const target = named(w, library, "Alice");
    ok(w.execute(insertReference, { workspace: w.id, node: item }, { kind: "insert", parent: home }));
    ok(w.execute(setAlias, home, item, "@Al"));
    equal(w.canMentionFromText(item, target, home), false);
    const before = w.version();
    equal(
      w.execute(
        completeInlineMention,
        { host: item, parent: home, start: 0, end: 3 },
        { kind: "existing", node: target },
      ),
      undefined,
    );
    deepStrictEqual(w.version(), before);
  } finally {
    w.close();
  }
});

test("concurrent whole-line Create on the same host converges on a single name copy across sync and unilateral Undo/Redo", () => {
  for (const rawText of ["@Topic", "@  Topic  "] as const) {
    const a = Workspace.create(1n);
    const { home, library } = a.system;
    const host = named(a, home, rawText);
    const baseVersion = a.version();
    const b = Workspace.open(a.snapshot(), 2n);
    try {
      const resA = a.execute(
        completeInlineMention,
        { host, parent: home, start: 0, end: rawText.length, expectedText: rawText },
        { kind: "create", name: "Topic" },
        { query: rawText.slice(1) },
      );
      const resB = b.execute(
        completeInlineMention,
        { host, parent: home, start: 0, end: rawText.length, expectedText: rawText },
        { kind: "create", name: "Topic" },
        { query: rawText.slice(1) },
      );
      deepStrictEqual(resA, { kind: "plainRef", parent: home, node: host, reused: true });
      deepStrictEqual(resB, { kind: "plainRef", parent: home, node: host, reused: true });

      const aUp = a.exportUpdates(baseVersion);
      const bUp = b.exportUpdates(baseVersion);
      a.importUpdates(bUp);
      b.importUpdates(aUp);

      deepStrictEqual(a.readNodeHeader(host).name, [{ text: "Topic" }]);
      deepStrictEqual(b.readNodeHeader(host).name, [{ text: "Topic" }]);
      deepStrictEqual(
        a.readOutline(library).rows.map((r) => r.node),
        [host],
      );
      deepStrictEqual(
        b.readOutline(library).rows.map((r) => r.node),
        [host],
      );

      // Unilateral Undo on A + sync restores the trigger without duplicating "Topic".
      const syncedVersion = a.version();
      ok(a.undo());
      b.importUpdates(a.exportUpdates(syncedVersion));
      deepStrictEqual(a.readNodeHeader(host).name, [{ text: rawText }]);
      deepStrictEqual(b.readNodeHeader(host).name, [{ text: rawText }]);

      const undoneVersion = a.version();
      ok(a.redo());
      b.importUpdates(a.exportUpdates(undoneVersion));
      deepStrictEqual(a.readNodeHeader(host).name, [{ text: "Topic" }]);
      deepStrictEqual(b.readNodeHeader(host).name, [{ text: "Topic" }]);
    } finally {
      a.close();
      b.close();
    }
  }
});

test("whole-line Create when Library already references host allocates a new Library node and replaces host in place with a plain reference", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library, trash } = w.system;
    const host = named(w, home, "@Shared");
    ok(w.execute(insertReference, { workspace: w.id, node: host }, { kind: "insert", parent: library }));

    const result = w.execute(
      completeInlineMention,
      { host, parent: home, start: 0, end: 7, expectedText: "@Shared" },
      { kind: "create", name: "Shared" },
      { query: "Shared" },
    );
    ok(result?.kind === "plainRef" && result.reused === false && result.parent === home && result.node !== host);
    const created = result.node;
    deepStrictEqual(
      w.readOutline(home).rows.map((row) => [row.node, row.link]),
      [[created, "reference"]],
    );
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => [row.node, row.link]),
      [
        [host, "reference"],
        [created, "original"],
      ],
    );
    deepStrictEqual(w.readNodeHeader(created).name, [{ text: "Shared" }]);
    equal(w.readOutline(trash).rows[0]?.node, host);

    ok(w.undo());
    deepStrictEqual(
      w.readOutline(home).rows.map((row) => [row.node, row.link]),
      [[host, "original"]],
    );
    deepStrictEqual(
      w.readOutline(library).rows.map((row) => row.node),
      [host],
    );
  } finally {
    w.close();
  }
});

test("cutting a UTF-16 surrogate pair refuses before allocation, leaving Library, Trash, and Redo untouched", () => {
  const w = Workspace.create(1n);
  try {
    const { home, library, trash } = w.system;
    const host = named(w, home, "😃@Al");
    named(w, home, "Temp");
    ok(w.undo());
    equal(w.canRedo(), true);

    const before = w.version();
    equal(
      w.execute(completeInlineMention, { host, parent: home, start: 1, end: 2 }, { kind: "create", name: "Al" }),
      undefined,
    );
    equal(
      w.execute(completeInlineMention, { host, parent: home, start: 0, end: 1 }, { kind: "create", name: "Al" }),
      undefined,
    );
    deepStrictEqual(w.version(), before);
    deepStrictEqual(w.readOutline(library).rows, []);
    deepStrictEqual(w.readOutline(trash).rows, []);
    equal(w.canRedo(), true);
  } finally {
    w.close();
  }
});

test("stale completion under a vanished projected template branch refuses for both projected children and shared referenced nodes", () => {
  for (const removal of ["untag", "moveGroup"] as const) {
    const a = Workspace.create(1n);
    const { home, library } = a.system;
    const instance = named(a, home, "Instance");
    const tag = a.execute(createAndApplyTag, [instance], "Template")!;
    const group = named(a, tag, "Group");
    const projectedLeafSource = named(a, group, "@Alice");
    const sharedNode = named(a, home, "@Bob");
    ok(a.execute(insertReference, { workspace: a.id, node: sharedNode }, { kind: "insert", parent: group }));
    const otherParent = named(a, home, "Elsewhere");

    const projectedGroup = a.readOutline(instance).rows[0]!.node;
    ok(isProjected(projectedGroup));
    const groupRows = a.readOutline(projectedGroup).rows;
    const projectedChild = groupRows[0]!.node;
    const sharedChild = groupRows[1]!.node;
    ok(isProjected(projectedChild));
    equal(sharedChild, sharedNode);

    const baseVersion = a.version();
    const b = Workspace.open(a.snapshot(), 2n);
    try {
      ok(
        removal === "untag"
          ? b.execute(removeTag, [instance], tag)
          : b.execute(move, { parent: tag, node: group }, otherParent),
      );
      a.importUpdates(b.exportUpdates(baseVersion));
      deepStrictEqual(a.readOutline(instance).rows, []);

      // Seed redo availability to verify rejections never clear Redo.
      named(a, home, "Temp");
      ok(a.undo());
      equal(a.canRedo(), true);
      const beforeVersion = a.version();

      equal(a.canMentionFromText(projectedChild), false);
      equal(a.canMentionFromText(projectedChild, undefined, projectedGroup), false);
      equal(a.canMentionFromText(sharedChild, undefined, projectedGroup), false);

      equal(
        a.execute(
          completeInlineMention,
          { host: projectedChild, parent: projectedGroup, start: 0, end: 6, expectedText: "@Alice" },
          { kind: "create", name: "Alice" },
          { query: "Alice" },
        ),
        undefined,
      );
      equal(
        a.execute(
          completeInlineMention,
          { host: sharedChild, parent: projectedGroup, start: 0, end: 4, expectedText: "@Bob" },
          { kind: "create", name: "Bob" },
          { query: "Bob" },
        ),
        undefined,
      );

      deepStrictEqual(a.version(), beforeVersion);
      deepStrictEqual(a.readOutline(instance).rows, []);
      deepStrictEqual(a.readNodeHeader(projectedLeafSource).name, [{ text: "@Alice" }]);
      deepStrictEqual(a.readNodeHeader(sharedNode).name, [{ text: "@Bob" }]);
      deepStrictEqual(a.readOutline(library).rows, []);
      equal(a.canRedo(), true);
    } finally {
      a.close();
      b.close();
    }
  }
});
