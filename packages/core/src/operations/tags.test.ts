// Purpose: Guards CRDT-native Observed-Remove ordered tag operations: add/remove add-wins concurrency, Lamport append ordering, Undo/Redo, undone-host re-tagging, and system-node refusal.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { child, id, type Replica } from "../graph/graph.test-support.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { history, run } from "../history/history.test-support.ts";
import type { NodeId } from "../store/node-id.ts";
import { sync } from "../store/replicas.test-support.ts";
import { hasValidTemplate } from "../tags/roles.ts";
import { templates } from "../tags/templates.ts";
import { workspace } from "./operations.test-support.ts";
import { addTemplate, removeTemplate } from "./tags.ts";
import { H, tagged } from "./tags.test-support.ts";

const T = id("T");
const U = id("U");
const V = id("V");
const trash = id("trash");

const tags = (r: Replica, host: NodeId = H) => templates(r, host) ?? [];

test("adding a tag already present writes nothing, and sequential tags preserve append order", () => {
  const [r] = tagged();
  run(r, (writer) => addTemplate(writer, H, T));
  const version = r.store.doc.oplogVersion().toJSON();
  run(r, (writer) => addTemplate(writer, H, T));
  deepStrictEqual([r.store.doc.oplogVersion().toJSON(), tags(r)], [version, [T]]);
  run(r, (writer) => addTemplate(writer, H, U));
  deepStrictEqual(tags(r), [T, U]);
});

for (const peers of [
  [1n, 2n],
  [2n, 1n],
]) {
  test(`two replicas tagging concurrently converge on deterministic order and independent Undo, peers ${peers.join(", ")}`, () => {
    const [a, b] = tagged(peers);
    run(a, (writer) => addTemplate(writer, H, T));
    run(b, (writer) => addTemplate(writer, H, U));
    sync(a, b);
    deepStrictEqual(tags(a), tags(b));
    deepStrictEqual(new Set(tags(a)), new Set([T, U]));
    history(a).undo();
    sync(a, b);
    deepStrictEqual([tags(a), tags(b)], [[U], [U]]);
  });
}

for (const peers of [
  [1n, 2n],
  [2n, 1n],
]) {
  test(`removing the last tag preserves a concurrently added different tag (add-wins), peers ${peers.join(", ")}`, () => {
    const [a, b] = tagged(peers);
    run(a, (writer) => addTemplate(writer, H, T));
    sync(a, b);
    run(a, (writer) => removeTemplate(writer, H, T));
    run(b, (writer) => addTemplate(writer, H, U));
    sync(a, b);
    deepStrictEqual([tags(a), tags(b)], [[U], [U]]);
    history(a).undo();
    sync(a, b);
    deepStrictEqual(
      [tags(a), tags(b)],
      [
        [T, U],
        [T, U],
      ],
    );
    history(a).redo();
    sync(a, b);
    deepStrictEqual([tags(a), tags(b)], [[U], [U]]);
  });
}

for (const peers of [
  [1n, 2n],
  [2n, 1n],
]) {
  test(`Remove tag leaves the same tag added concurrently in place, peers ${peers.join(", ")}`, () => {
    const [a, b] = tagged(peers);
    run(a, (writer) => addTemplate(writer, H, V));
    sync(a, b);
    run(a, (writer) => addTemplate(writer, H, T));
    run(a, (writer) => removeTemplate(writer, H, T));
    run(b, (writer) => addTemplate(writer, H, T));
    sync(a, b);
    for (const r of [a, b]) {
      deepStrictEqual(tags(r), [V, T]);
    }
  });
}

test("concurrent removals of the same tag stay removed after one replica undoes, and serial re-add appends to the end", () => {
  const [a, b] = tagged();
  run(a, (writer) => addTemplate(writer, H, T));
  sync(a, b);
  run(a, (writer) => removeTemplate(writer, H, T));
  run(b, (writer) => removeTemplate(writer, H, T));
  sync(a, b);
  deepStrictEqual([tags(a), tags(b)], [[], []]);

  history(a).undo();
  sync(a, b);
  deepStrictEqual([tags(a), tags(b)], [[], []]);

  history(b).undo();
  sync(a, b);
  deepStrictEqual([tags(a), tags(b)], [[T], [T]]);

  run(a, (writer) => removeTemplate(writer, H, T));
  run(a, (writer) => addTemplate(writer, H, U));
  run(a, (writer) => addTemplate(writer, H, T));
  deepStrictEqual(tags(a), [U, T]);
});

test("tagging an undone host makes it real without reviving stale tags, shows the new tag, and can be removed", () => {
  const [r] = tagged();
  const C = id("C");
  run(r, (writer) => writer.create([child("C", "H")]));
  run(r, (writer) => addTemplate(writer, C, U));
  history(r).undo();
  history(r).undo();
  deepStrictEqual([isPresent(r, C), tags(r, C)], [false, []]);

  run(r, (writer) => addTemplate(writer, C, T));
  deepStrictEqual([isPresent(r, C), ownerOf(r, C), tags(r, C), hasValidTemplate(r, C)], [true, trash, [T], true]);

  run(r, (writer) => removeTemplate(writer, C, T));
  deepStrictEqual([tags(r, C), hasValidTemplate(r, C)], [[], false]);
});

test("a system node is never tagged and its tags never change", () => {
  const [r] = workspace([{ name: "T", parent: "schema" }]);
  run(r!, (writer) => addTemplate(writer, T, id("supertag")));
  const before = r!.store.doc.oplogVersion().toJSON();
  run(r!, (writer) => {
    addTemplate(writer, id("supertag"), T);
    removeTemplate(writer, id("supertag"), id("supertag"));
  });
  deepStrictEqual([r!.store.doc.oplogVersion().toJSON(), tags(r!, id("supertag"))], [before, [id("supertag")]]);
});
