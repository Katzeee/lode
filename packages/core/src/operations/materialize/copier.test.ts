// Purpose: Guards the creation facts of copies: the creator's Undo, before or after another replica's write into a copy, keeps that supported copy owned and listed with its facts, while the creator's own writes are reverted.

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { nameString, writableName } from "../../graph/content.ts";
import { id } from "../../graph/graph.test-support.ts";
import { kindRead } from "../../graph/document-type.ts";
import { ownerOf, sourceRead } from "../../graph/presence.ts";
import { history, run } from "../../history/history.test-support.ts";
import { sync } from "../../store/replicas.test-support.ts";
import { materialize } from "./materialize.ts";
import { at, copyIn, fixture, lines } from "./materialize.test-support.ts";

const R = copyIn("R");
const c = copyIn("c");
const d = copyIn("d");
const T = copyIn("T");

for (const receivedFirst of [true, false]) {
  test(`the creator's Undo keeps a copy another replica supports listed by its host, with its facts (received first: ${receivedFirst})`, () => {
    const [a, b] = fixture([1n, 2n]);
    run(a!, (writer) => {
      materialize(writer, at(id("I"), "R"));
      writer.touch(c);
      writableName(a!, c).insert(1, "A");
    });
    sync(a!, b!);
    run(b!, (writer) => {
      writer.touch(d);
      writableName(b!, d).insert(1, "B");
    });
    if (receivedFirst) {
      sync(a!, b!);
    }
    history(a!).undo();
    sync(a!, b!);

    for (const r of [a!, b!]) {
      // R and c stay present through d, which B supports; X's adoption is reverted (X existed before),
      // while R's own initial reference listing of X stays intact as part of R's creation state.
      deepStrictEqual(lines(r, id("I")), [[R, "original"]]);
      deepStrictEqual(lines(r, R), [
        [c, "original"],
        [d, "reference"],
        [id("X"), "reference"],
      ]);
      deepStrictEqual(lines(r, c), [[d, "original"]]);
      deepStrictEqual(
        [sourceRead(r, R), ownerOf(r, d), nameString(r, c), nameString(r, d), ownerOf(r, id("X"))],
        [id("R"), c, "c", "dB", undefined],
      );
      deepStrictEqual([kindRead(r, T), ownerOf(r, T)], [undefined, id("trash")], "an unsupported copy reads as undone");
    }
  });
}
