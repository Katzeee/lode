// Purpose: Guards copied field and explicit reference identity, one-step undo, and paste refusals.

import { deepStrictEqual, equal, notEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  Workspace,
  becomeTuple,
  create,
  createAndApplyTag,
  editText,
  insertReference,
  pasteOutlineRow,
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

      const copy = workspace.execute(pasteOutlineRow, target, {
        kind: "atRow",
        row: { parent, node: placeholder },
      })!;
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
      const sameParentCopy = workspace.execute(pasteOutlineRow, target, { kind: "insert", parent: home })!;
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
    const copy = workspace.execute(pasteOutlineRow, payload, destination)!;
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

test("concurrent field copies keep both tuples, and Undo restores the placeholder and keeps the remote copy", () => {
  const a = Workspace.create(1n);
  const { home } = a.system;
  const source = a.execute(becomeTuple, { parent: home, node: a.execute(create, home)! }, { name: "Field" }, "Value")!;
  const parent = a.execute(create, home)!;
  const blank = a.execute(create, parent)!;
  const base = a.version();
  const b = Workspace.open(a.snapshot(), 2n);
  try {
    const payload = { workspace: a.id, node: source };
    const destination = { kind: "atRow" as const, row: { parent, node: blank } };
    const local = a.execute(pasteOutlineRow, payload, destination)!.node;
    const remote = b.execute(pasteOutlineRow, payload, destination)!.node;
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
