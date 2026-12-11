// Purpose: Guards copied field and explicit reference identity, one-step undo, and paste refusals.

import { deepStrictEqual, equal, notEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  addTag,
  becomeTuple,
  create,
  createAndApplyTag,
  createSupertag,
  editText,
  insertReference,
  isProjected,
  pasteOutlineRows,
  deleteOccurrence,
  promote,
  removeTag,
  setTupleVertical,
} from "../index.ts";

test("pasting a copied field allocates a tuple, shares its definition and nonempty primary, and undoes once", () => {
  for (const initialValue of ["", "Primary"]) {
    const workspace = Workspace.create(1n);
    try {
      const { home } = workspace.system;
      const source = workspace.execute(
        becomeTuple,
        { parent: home, node: workspace.execute(create, home)! },
        { name: "Shared field" },
        initialValue,
      )!;
      ok(workspace.execute(setTupleVertical, source, true));
      const extra = workspace.execute(create, source)!;
      workspace.execute(editText, extra, [{ insert: "Additional value" }]);
      const beforeValues = workspace.readOutline(source).rows;
      const primary = beforeValues[0]!.node;
      const definition = workspace.readNodeHeader(source).definition;
      const parent = workspace.execute(create, home)!;
      const placeholder = workspace.execute(create, parent)!;
      const sibling = workspace.execute(create, parent)!;
      const target = { workspace: workspace.id, node: source };

      const clipboard = { workspace: workspace.id, nodes: [source] };
      const [copy] = workspace.execute(pasteOutlineRows, clipboard, {
        kind: "atRow",
        row: { parent, node: placeholder },
      });
      ok(copy);
      notEqual(copy.node, source);
      equal(workspace.isTupleVertical(source), true);
      equal(workspace.isTupleVertical(copy.node), false);
      deepStrictEqual(
        workspace.readOutline(parent).rows.map(({ node, link }) => [node, link]),
        [
          [copy.node, "original"],
          [sibling, "original"],
        ],
      );
      equal(workspace.readNodeHeader(copy.node).definition, definition);
      const values = workspace.readOutline(copy.node).rows;
      equal(values.length, 1);
      if (initialValue === "") {
        notEqual(values[0]!.node, primary);
        equal(values[0]!.link, "original");
        deepStrictEqual(values[0]!.name, []);
      } else {
        equal(values[0]!.node, primary);
        equal(values[0]!.link, "reference");
        deepStrictEqual(values[0]!.name, [{ text: initialValue }]);
      }
      deepStrictEqual(workspace.readOutline(source).rows, beforeValues);

      ok(workspace.undo());
      deepStrictEqual(
        workspace.readOutline(parent).rows.map(({ node }) => node),
        [placeholder, sibling],
      );
      deepStrictEqual(workspace.readOutline(source).rows, beforeValues);
      ok(workspace.redo());
      equal(workspace.readOutline(parent).rows[0]!.node, copy.node);

      const reference = workspace.execute(insertReference, target, { kind: "insert", parent })!;
      deepStrictEqual(reference, { parent, node: source });
      equal(workspace.readOutline(parent).rows.at(-1)!.link, "reference");
      const [sameParentCopy] = workspace.execute(pasteOutlineRows, clipboard, { kind: "insert", parent: home });
      ok(sameParentCopy);
      notEqual(sameParentCopy.node, source);
    } finally {
      workspace.close();
    }
  }
});

test("a copied field may replace an empty field value with a new owned field", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home } = workspace.system;
    const field = (name: string) =>
      workspace.execute(becomeTuple, { parent: home, node: workspace.execute(create, home)! }, { name })!;
    const source = field("Source");
    const parent = field("Destination");
    const blank = workspace.readOutline(parent).rows[0]!.node;
    const destination = { kind: "atRow" as const, row: { parent, node: blank } };
    const payload = { workspace: workspace.id, node: source };
    equal(workspace.execute(insertReference, payload, destination), undefined);
    const [copy] = workspace.execute(pasteOutlineRows, { workspace: workspace.id, nodes: [source] }, destination);
    ok(copy);
    notEqual(copy.node, source);
    deepStrictEqual(
      workspace.readOutline(parent).rows.map(({ node, link }) => [node, link]),
      [[copy.node, "original"]],
    );
    ok(workspace.undo());
    deepStrictEqual(
      workspace.readOutline(parent).rows.map(({ node }) => node),
      [blank],
    );
  } finally {
    workspace.close();
  }
});

for (const fieldFirst of [true, false]) {
  const order = fieldFirst ? "field then plain node" : "plain node then field";
  test(`pasting ${order} into an empty field value retains both rows and undoes as one command`, () => {
    const workspace = Workspace.create(1n);
    try {
      const { home, trash } = workspace.system;
      const field = (name: string) =>
        workspace.execute(becomeTuple, { parent: home, node: workspace.execute(create, home)! }, { name })!;
      const source = field("Field");
      const plain = workspace.execute(create, home)!;
      workspace.execute(editText, plain, [{ insert: "Plain" }]);
      const parent = field("Slot");
      const [blank] = workspace.readOutline(parent).rows;
      ok(blank);
      const destination = { kind: "atRow" as const, row: { parent, node: blank.node } };
      equal(workspace.execute(insertReference, { workspace: workspace.id, node: plain }, destination), undefined);

      const pasted = workspace.execute(
        pasteOutlineRows,
        { workspace: workspace.id, nodes: fieldFirst ? [source, plain] : [plain, source] },
        destination,
      );
      equal(pasted.length, 2);
      const copy = pasted[fieldFirst ? 0 : 1]!.node;
      notEqual(copy, source);
      equal(workspace.readNodeHeader(copy).definition, workspace.readNodeHeader(source).definition);
      deepStrictEqual(
        workspace.readOutline(parent).rows.map(({ node, link }) => [node, link]),
        fieldFirst
          ? [
              [copy, "original"],
              [plain, "reference"],
            ]
          : [
              [plain, "reference"],
              [copy, "original"],
            ],
      );
      equal(workspace.readOutline(home).rows.find((row) => row.node === plain)?.link, "original");
      equal(workspace.readOutline(trash).rows.find((row) => row.node === blank.node)?.link, "original");
      ok(workspace.undo());
      deepStrictEqual(workspace.readOutline(parent).rows, [blank]);
    } finally {
      workspace.close();
    }
  });
}

test("pasting a single copied plain node into an empty field value replaces the slot and undoes once", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home, trash } = workspace.system;
    const plain = workspace.execute(create, home)!;
    workspace.execute(editText, plain, [{ insert: "Plain" }]);
    const slot = workspace.execute(
      becomeTuple,
      { parent: home, node: workspace.execute(create, home)! },
      { name: "Slot" },
    )!;
    const [blank] = workspace.readOutline(slot).rows;
    ok(blank);
    const destination = { kind: "atRow" as const, row: { parent: slot, node: blank.node } };
    const version = workspace.version();
    equal(workspace.execute(insertReference, { workspace: workspace.id, node: plain }, destination), undefined);
    deepStrictEqual(workspace.version(), version);

    const pasted = workspace.execute(pasteOutlineRows, { workspace: workspace.id, nodes: [plain] }, destination);
    deepStrictEqual(pasted, [{ parent: slot, node: plain }]);
    deepStrictEqual(
      workspace.readOutline(slot).rows.map(({ node, link }) => [node, link]),
      [[plain, "reference"]],
    );
    equal(workspace.readOutline(trash).rows.find((row) => row.node === blank.node)?.link, "original");
    ok(workspace.undo());
    deepStrictEqual(workspace.readOutline(slot).rows, [blank]);
  } finally {
    workspace.close();
  }
});

test("intentional difference: pasting a single copied plain node at a caret into a nonempty field value is refused with zero writes, while mixed selections and row-mode paste insert all items", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home } = workspace.system;
    const plain = workspace.execute(create, home)!;
    workspace.execute(editText, plain, [{ insert: "Plain" }]);
    const field = workspace.execute(
      becomeTuple,
      { parent: home, node: workspace.execute(create, home)! },
      { name: "Field" },
      "Primary",
    )!;
    const primary = workspace.readOutline(field).rows[0]!.node;
    const slot = workspace.execute(
      becomeTuple,
      { parent: home, node: workspace.execute(create, home)! },
      { name: "Slot" },
      "BeforeAfter",
    )!;
    const before = workspace.readOutline(slot).rows;
    const destination = { kind: "atRow" as const, row: before[0]! };
    const version = workspace.version();

    // Explicit reference paste to a field value is refused.
    equal(workspace.execute(insertReference, { workspace: workspace.id, node: plain }, destination), undefined);
    deepStrictEqual(workspace.version(), version);

    // Single copied plain node at a caret into nonempty text (inline reference in reference `vX`) is refused with zero writes.
    deepStrictEqual(workspace.execute(pasteOutlineRows, { workspace: workspace.id, nodes: [plain] }, destination), []);
    deepStrictEqual(workspace.readOutline(slot).rows, before);
    deepStrictEqual(workspace.version(), version);

    // Mixed selections in both orders insert both the field copy and plain reference in exact order and undo once.
    for (const fieldFirst of [true, false]) {
      const inserted = workspace.execute(
        pasteOutlineRows,
        { workspace: workspace.id, nodes: fieldFirst ? [field, plain] : [plain, field] },
        destination,
      );
      equal(inserted.length, 2);
      const copy = inserted[fieldFirst ? 0 : 1]!.node;
      notEqual(copy, field);
      equal(workspace.readNodeHeader(copy).definition, workspace.readNodeHeader(field).definition);
      deepStrictEqual(
        workspace.readOutline(copy).rows.map(({ node, link }) => [node, link]),
        [[primary, "reference"]],
      );
      deepStrictEqual(
        workspace.readOutline(slot).rows.map(({ node, link }) => [node, link]),
        fieldFirst
          ? [
              [before[0]!.node, "original"],
              [copy, "original"],
              [plain, "reference"],
            ]
          : [
              [before[0]!.node, "original"],
              [plain, "reference"],
              [copy, "original"],
            ],
      );
      ok(workspace.undo());
      deepStrictEqual(workspace.readOutline(slot).rows, before);
    }

    // Row-selection paste (`atCaret: false`) inserts a single plain node after the nonempty field value and undoes once.
    const rowMode = workspace.execute(pasteOutlineRows, { workspace: workspace.id, nodes: [plain] }, destination, {
      atCaret: false,
    });
    deepStrictEqual(rowMode, [{ parent: slot, node: plain }]);
    deepStrictEqual(
      workspace.readOutline(slot).rows.map(({ node, link }) => [node, link]),
      [
        [before[0]!.node, "original"],
        [plain, "reference"],
      ],
    );
    ok(workspace.undo());
    deepStrictEqual(workspace.readOutline(slot).rows, before);
  } finally {
    workspace.close();
  }
});

test("concurrent field copies keep both tuples, and Undo restores the placeholder and keeps the remote copy", () => {
  const a = Workspace.create(1n);
  const { home } = a.system;
  const source = a.execute(becomeTuple, { parent: home, node: a.execute(create, home)! }, { name: "Field" }, "Value")!;
  const parent = a.execute(create, home)!;
  const blank = a.execute(create, parent)!;
  const base = a.version();
  const b = Workspace.open(a.snapshot(), 2n);
  try {
    const payload = { workspace: a.id, nodes: [source] };
    const destination = { kind: "atRow" as const, row: { parent, node: blank } };
    const local = a.execute(pasteOutlineRows, payload, destination)[0]!.node;
    const remote = b.execute(pasteOutlineRows, payload, destination)[0]!.node;
    const localUpdates = a.exportUpdates(base);
    a.importUpdates(b.exportUpdates(base));
    b.importUpdates(localUpdates);
    notEqual(local, remote);
    deepStrictEqual(a.readOutline(parent).rows, b.readOutline(parent).rows);
    deepStrictEqual(new Set(a.readOutline(parent).rows.map(({ node }) => node)), new Set([local, remote]));
    ok(a.undo());
    b.importUpdates(a.exportUpdates(base));
    deepStrictEqual(a.readOutline(parent).rows, b.readOutline(parent).rows);
    deepStrictEqual(
      a.readOutline(parent).rows.map(({ node, link }) => [node, link]),
      [
        [blank, "original"],
        [remote, "original"],
      ],
    );
  } finally {
    b.close();
    a.close();
  }
});

test("intentional difference: copying an empty projected field is read-only for the source", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home } = workspace.system;
    const tag = workspace.execute(createSupertag, "Template");
    const templateField = workspace.execute(
      becomeTuple,
      { parent: tag, node: workspace.execute(create, tag)! },
      { name: "Shared field" },
    )!;
    const instance = workspace.execute(create, home)!;
    const siblingInstance = workspace.execute(create, home)!;
    ok(workspace.execute(addTag, [instance, siblingInstance], tag));
    const [projected] = workspace.readOutline(instance).rows;
    ok(projected && isProjected(projected.node));
    const definition = workspace.readNodeHeader(templateField).definition;
    const before = [tag, templateField, instance, siblingInstance].map((node) => workspace.readOutline(node));
    const target = workspace.execute(create, home)!;

    const [copied] = workspace.execute(
      pasteOutlineRows,
      { workspace: workspace.id, nodes: [projected.node] },
      { kind: "insert", parent: target },
    );
    ok(copied);
    notEqual(copied.node, templateField);
    equal(workspace.readNodeHeader(copied.node).definition, definition);
    const [empty] = workspace.readOutline(copied.node).rows;
    ok(empty && !isProjected(empty.node));
    equal(empty.link, "original");
    deepStrictEqual(empty.name, []);
    notEqual(empty.node, workspace.readOutline(templateField).rows[0]!.node);
    deepStrictEqual(
      [tag, templateField, instance, siblingInstance].map((node) => workspace.readOutline(node)),
      before,
    );
    ok(workspace.undo());
    deepStrictEqual(workspace.readOutline(target).rows, []);
  } finally {
    workspace.close();
  }
});

test("pasting multiple copied fields replaces one placeholder, retains their order, and undoes the whole paste", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home } = workspace.system;
    const field = (name: string) =>
      workspace.execute(becomeTuple, { parent: home, node: workspace.execute(create, home)! }, { name })!;
    const a = field("A");
    const b = field("B");
    const parent = workspace.execute(create, home)!;
    const before = workspace.execute(create, parent)!;
    const blank = workspace.execute(create, parent)!;
    const after = workspace.execute(create, parent)!;
    const pasted = workspace.execute(
      pasteOutlineRows,
      { workspace: workspace.id, nodes: [a, b] },
      { kind: "atRow", row: { parent, node: blank } },
    );
    equal(pasted.length, 2);
    const copies = pasted.map(({ node }) => node);
    notEqual(copies[0], a);
    notEqual(copies[1], b);
    notEqual(copies[0], copies[1]);
    deepStrictEqual(
      copies.map((node) => workspace.readNodeHeader(node).definition),
      [a, b].map((node) => workspace.readNodeHeader(node).definition),
    );
    deepStrictEqual(
      workspace.readOutline(parent).rows.map(({ node }) => node),
      [before, ...copies, after],
    );
    ok(workspace.undo());
    deepStrictEqual(
      workspace.readOutline(parent).rows.map(({ node }) => node),
      [before, blank, after],
    );
    ok(workspace.redo());
    deepStrictEqual(
      workspace.readOutline(parent).rows.map(({ node }) => node),
      [before, ...copies, after],
    );
  } finally {
    workspace.close();
  }
});

test("replacing an empty row with a reference shares its target and is one undo step", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home } = workspace.system;
    const node = workspace.execute(create, home)!;
    const parent = workspace.execute(create, home)!;
    const placeholder = workspace.execute(create, parent)!;
    const sibling = workspace.execute(create, parent)!;
    workspace.execute(editText, node, [{ insert: "Original" }]);
    const reference = { workspace: workspace.id, node };
    const occurrence = workspace.execute(insertReference, reference, {
      kind: "atRow",
      row: { parent, node: placeholder },
    });
    deepStrictEqual(occurrence, { parent, node });
    deepStrictEqual(
      workspace.readOutline(parent).rows.map((row) => [row.node, row.link]),
      [
        [node, "reference"],
        [sibling, "original"],
      ],
    );
    ok(workspace.undo());
    deepStrictEqual(
      workspace.readOutline(parent).rows.map((row) => row.node),
      [placeholder, sibling],
    );
    ok(workspace.redo());
    workspace.execute(editText, node, [{ insert: "Shared " }]);
    deepStrictEqual(workspace.readOutline(parent).rows[0]?.name, [{ text: "Shared Original" }]);
    ok(workspace.execute(promote, occurrence));
    equal(workspace.readOutline(parent).rows[0]?.link, "original");
    equal(workspace.readOutline(home).rows[0]?.link, "reference");
    ok(workspace.execute(deleteOccurrence, { parent: home, node }));
    equal(workspace.readOutline(parent).rows[0]?.node, node);
  } finally {
    workspace.close();
  }
});

test("intentional difference: a foreign clipboard address is refused without changing history", () => {
  const a = Workspace.create(1n);
  const b = Workspace.create(2n);
  try {
    const node = a.execute(create, a.system.home)!;
    const foreign = b.execute(create, b.system.home)!;
    const parent = a.execute(create, a.system.home)!;
    const row = a.execute(create, parent)!;
    a.execute(editText, row, [{ insert: "Keep me" }]);
    const before = a.version();
    equal(a.execute(insertReference, { workspace: b.id, node: foreign }, { kind: "insert", parent }), undefined);
    equal(a.execute(insertReference, { workspace: a.id, node }, { kind: "atRow", row: { parent, node } }), undefined);
    equal(a.execute(insertReference, { workspace: a.id, node }, { kind: "insert", parent, position: -1 }), undefined);
    deepStrictEqual(a.version(), before);
    ok(a.execute(insertReference, { workspace: a.id, node }, { kind: "atRow", row: { parent, node: row } }));
    deepStrictEqual(
      a.readOutline(parent).rows.map((line) => line.node),
      [row, node],
    );
    const pasted = a.version();
    equal(a.execute(insertReference, { workspace: a.id, node }, { kind: "insert", parent }), undefined);
    deepStrictEqual(a.version(), pasted);
  } finally {
    a.close();
    b.close();
  }
});

test("pasting replaces an empty row after its last tag is removed", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home } = workspace.system;
    const target = workspace.execute(create, home)!;
    const parent = workspace.execute(create, home)!;
    const row = workspace.execute(create, parent)!;
    const tag = workspace.execute(createAndApplyTag, [row], "Removed")!;
    ok(workspace.execute(removeTag, [row], tag));
    const result = workspace.execute(
      insertReference,
      { workspace: workspace.id, node: target },
      {
        kind: "atRow",
        row: { parent, node: row },
      },
    );
    deepStrictEqual(result, { parent, node: target });
    deepStrictEqual(
      workspace.readOutline(parent).rows.map(({ node }) => node),
      [target],
    );
    ok(workspace.undo());
    deepStrictEqual(
      workspace.readOutline(parent).rows.map(({ node }) => node),
      [row],
    );
    deepStrictEqual(workspace.readNodeHeader(row).tags, []);
  } finally {
    workspace.close();
  }
});

test("intentional difference: paste after an empty-looking row preserves its live metadata", () => {
  const workspace = Workspace.create(1n);
  try {
    const { home, supertag } = workspace.system;
    const target = workspace.execute(create, home)!;
    const parent = workspace.execute(create, home)!;
    const row = workspace.execute(create, parent)!;
    const sibling = workspace.execute(create, parent)!;
    const tag = workspace.execute(createAndApplyTag, [row], "Hidden")!;
    ok(workspace.execute(removeTag, [tag], supertag));
    deepStrictEqual(workspace.readNodeHeader(row).tags, []);
    deepStrictEqual(workspace.readOutline(row).rows, []);
    const paste = workspace.execute(
      insertReference,
      { workspace: workspace.id, node: target },
      {
        kind: "atRow",
        row: { parent, node: row },
      },
    );
    deepStrictEqual(paste, { parent, node: target });
    deepStrictEqual(
      workspace.readOutline(parent).rows.map((line) => line.node),
      [row, target, sibling],
    );
    ok(workspace.undo());
    deepStrictEqual(
      workspace.readOutline(parent).rows.map((line) => line.node),
      [row, sibling],
    );
    ok(workspace.undo());
    deepStrictEqual(
      workspace.readNodeHeader(row).tags.map((item) => item.node),
      [tag],
    );
  } finally {
    workspace.close();
  }
});

test("concurrent pastes of the same target converge to one reference and undo only withdraws the local paste", () => {
  const a = Workspace.create(1n);
  const { home } = a.system;
  const parent = a.execute(create, home)!;
  const node = a.execute(create, home)!;
  const base = a.version();
  const b = Workspace.open(a.snapshot(), 2n);
  try {
    const target = { workspace: a.id, node };
    ok(a.execute(insertReference, target, { kind: "insert", parent }));
    ok(b.execute(insertReference, target, { kind: "insert", parent }));
    a.importUpdates(b.exportUpdates(base));
    b.importUpdates(a.exportUpdates(base));
    deepStrictEqual(
      a.readOutline(parent).rows.map(({ node }) => node),
      [node],
    );
    ok(a.undo());
    b.importUpdates(a.exportUpdates(base));
    deepStrictEqual(a.readOutline(parent).rows, b.readOutline(parent).rows);
    deepStrictEqual(
      a.readOutline(parent).rows.map(({ node }) => node),
      [node],
    );
  } finally {
    b.close();
    a.close();
  }
});
