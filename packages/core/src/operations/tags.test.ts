// Purpose: Guards tag writes: first tags on derived ids converging across replicas, no rewrite of a folded tag, empty first values replaced, removal across every contribution and through a referenced application, retired generations left alone, and the correction for a tag written into an undone host.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { writableName } from "../graph/content.ts";
import { child, command, id, type Replica } from "../graph/graph.test-support.ts";
import { effectiveMetanode } from "../graph/metanode.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { kindRead } from "../graph/document-type.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { tupleValues } from "../graph/tuples.ts";
import { history, run } from "../history/history.test-support.ts";
import { insertListing } from "../store/listings.ts";
import { relationRecords } from "../store/facts.ts";
import { sync } from "../store/replicas.test-support.ts";
import { applications, rawTagValues } from "../tags/fold.ts";
import { hasValidTemplate } from "../tags/roles.ts";
import { tag } from "../tags/tags.test-support.ts";
import { workspace } from "./operations.test-support.ts";
import { addTemplate, createMetanodeIfMissing, removeMetanodeIfEmpty, removeTemplate } from "./tags.ts";
import { referencedApplication, tagged, undoneCopy, withApplication } from "./tags.test-support.ts";

const H = id("H");
const T = id("T");
const U = id("U");
const V = id("V");
const trash = id("trash");
const META = id("H:meta");
const APPLICATION = id("H:meta:tags");

const tags = (r: Replica, host = H) => rawTagValues(r, host).map((value) => value.node);
const versionOf = (r: Replica) => r.store.doc.oplogVersion().toJSON();
const metaTargets = (r: Replica, host = H) =>
  relationRecords.read(r.store, host).flatMap((record) => (record.type === "meta" ? [record.target] : []));
const values = (r: Replica, application: string) => tupleValues(r, id(application)).map((value) => value.node);

test("a first tag creates its metanode and application at their derived ids, owned by the host and not listed", () => {
  const [r] = tagged();
  run(r, (writer) => addTemplate(writer, H, T));
  deepStrictEqual(
    [tags(r), effectiveMetanode(r, H), ownerOf(r, META), lists(r, H, META), kindRead(r, META)],
    [[T], META, H, false, "metanode"],
  );
  deepStrictEqual(
    [applications(r, META), ownerOf(r, APPLICATION), kindRead(r, APPLICATION)],
    [[APPLICATION], META, "tuple"],
  );
});

for (const peers of [
  [1n, 2n],
  [2n, 1n],
]) {
  test(`two replicas tagging first concurrently converge on one list, peers ${peers.join(", ")}`, () => {
    const [a, b] = tagged(peers);
    run(a, (writer) => addTemplate(writer, H, T));
    run(b, (writer) => addTemplate(writer, H, U));
    sync(a, b);
    deepStrictEqual(tags(a), tags(b));
    deepStrictEqual(new Set(tags(a)), new Set([T, U]));
    for (const r of [a, b]) {
      deepStrictEqual([effectiveMetanode(r, H), applications(r, META)], [META, [APPLICATION]]);
    }
  });
}

test("a first tag undone reads no metanode with both nodes first in Trash; a new tag takes the next generation", () => {
  const [r] = tagged();
  run(r, (writer) => addTemplate(writer, H, T));
  history(r).undo();
  deepStrictEqual([tags(r), effectiveMetanode(r, H)], [[], undefined]);
  deepStrictEqual(listedNodes(r, trash).slice(0, 2), [META, APPLICATION]);

  history(r).redo();
  deepStrictEqual([tags(r), effectiveMetanode(r, H), ownerOf(r, META)], [[T], META, H]);
  history(r).undo();

  run(r, (writer) => addTemplate(writer, H, U));
  deepStrictEqual([tags(r), effectiveMetanode(r, H)], [[U], id("H:meta#1")]);
  deepStrictEqual(applications(r, id("H:meta#1")), [id("H:meta#1:tags")]);
  deepStrictEqual([isPresent(r, META), ownerOf(r, META)], [false, trash]);
});

test("adding a tag already in the folded values writes nothing, even when another candidate contributes it", () => {
  const [r] = tagged();
  run(r, (writer) => addTemplate(writer, H, T));
  const version = versionOf(r);
  run(r, (writer) => addTemplate(writer, H, T));
  deepStrictEqual(versionOf(r), version);

  const [c] = tagged();
  tag(c, "H", ["T"], "M1");
  tag(c, "H", ["U"], "M2");
  const candidates = versionOf(c);
  run(c, (writer) => addTemplate(writer, H, U));
  deepStrictEqual(versionOf(c), candidates);
  deepStrictEqual(values(c, "M1:tags"), [T]);
});

test("an owned empty first value goes to the top of Trash and off the application when the tag replaces it", () => {
  const [r] = tagged();
  withApplication(r, [child("E", "A")]);
  deepStrictEqual(tags(r), [id("E")]);
  run(r, (writer) => addTemplate(writer, H, T));
  deepStrictEqual([tags(r), values(r, "A"), ownerOf(r, id("E"))], [[T], [T], trash]);
  strictEqual(listedNodes(r, trash)[0], id("E"));
  deepStrictEqual([applications(r, id("M")), effectiveMetanode(r, H)], [[id("A")], id("M")]);
});

test("an empty first value owned elsewhere is only unlisted when the tag replaces it, and later values keep their place", () => {
  const [r] = tagged();
  command(r, [child("E", "H")]);
  withApplication(r);
  command(r, [], () => {
    insertListing(r.store, id("A"), id("E"));
    insertListing(r.store, id("A"), U);
  });
  deepStrictEqual(tags(r), [id("E"), U]);
  run(r, (writer) => addTemplate(writer, H, T));
  deepStrictEqual([tags(r), ownerOf(r, id("E")), lists(r, H, id("E"))], [[T, U], H, true]);
  strictEqual(lists(r, trash, id("E")), false);
});

test("replacing an empty value that alone kept its application present keeps the application and its tag", () => {
  const [a, b] = tagged();
  run(a, (writer) =>
    writer.create(
      [
        child("H:meta", "H", { listed: false, kind: "metanode" }),
        child("H:meta:tags", "H:meta", { kind: "tuple", tupleDefinitionId: id("tags") }),
        child("E", "H:meta:tags"),
      ],
      [{ host: H, relation: { type: "meta", target: META } }],
    ),
  );
  sync(a, b);
  run(b, (writer) => writer.touch(id("E")));
  history(a).undo();
  sync(a, b);
  deepStrictEqual(tags(a), [id("E")]);

  run(a, (writer) => addTemplate(writer, H, T));
  deepStrictEqual([tags(a), ownerOf(a, APPLICATION), ownerOf(a, META)], [[T], META, H]);
});

test("a tag from either concurrent candidate is read and removed, and a tag in both leaves both", () => {
  const [a, b] = tagged();
  tag(a, "H", ["T", "V"], "M1");
  tag(b, "H", ["U", "V"], "M2");
  sync(a, b);
  deepStrictEqual(tags(a), [T, V, U]);

  run(a, (writer) => removeTemplate(writer, H, U));
  deepStrictEqual([tags(a), lists(a, id("M2"), id("M2:tags"))], [[T, V], true]);
  run(a, (writer) => removeTemplate(writer, H, V));
  deepStrictEqual([values(a, "M1:tags"), values(a, "M2:tags").length], [[T], 1]);
  deepStrictEqual(tags(a), [T]);
  strictEqual(lists(a, id("M2"), id("M2:tags")), false, "the application left empty detaches");
});

test("removal reaches a tag the fold reads twice, referenced in one candidate and owned in another", () => {
  const [a, b] = tagged();
  tag(a, "H", ["T", "V"], "M1");
  command(
    b,
    [
      child("M2", "H", { listed: false, kind: "metanode" }),
      child("M2:tags", "M2", { kind: "tuple", tupleDefinitionId: id("tags") }),
      child("X", "M2:tags"),
    ],
    () => writableName(b, id("X")).insert(0, "x"),
    [{ host: H, relation: { type: "meta", target: id("M2") } }],
  );
  sync(a, b);
  command(a, [], () => insertListing(a.store, id("M1:tags"), id("X"), 0));
  deepStrictEqual(tags(a), [id("X"), T, V, id("X")]);

  run(a, (writer) => removeTemplate(writer, H, id("X")));
  deepStrictEqual(tags(a), [T, V]);
});

test("replicas with different retirement views keep their metanodes apart, and the fold reads both", () => {
  const [a, b] = tagged();
  run(a, (writer) => addTemplate(writer, H, T));
  history(a).undo();
  run(a, (writer) => addTemplate(writer, H, U));
  run(b, (writer) => addTemplate(writer, H, V));
  sync(a, b);
  for (const r of [a, b]) {
    deepStrictEqual(tags(r), [V, U]);
    strictEqual(effectiveMetanode(r, H), META);
  }
  run(a, (writer) => removeTemplate(writer, H, U));
  deepStrictEqual(tags(a), [V]);
});

test("re-adding after removal takes the next application generation, and the retired one stays as it was", () => {
  const [r] = tagged();
  run(r, (writer) => addTemplate(writer, H, T));
  run(r, (writer) => removeTemplate(writer, H, T));
  const retired = values(r, "H:meta:tags");
  strictEqual(retired.length, 1);
  deepStrictEqual(
    [
      tags(r),
      ownerOf(r, APPLICATION),
      lists(r, META, APPLICATION),
      lists(r, trash, APPLICATION),
      ownerOf(r, retired[0]!),
    ],
    [[], undefined, false, false, APPLICATION],
  );

  run(r, (writer) => addTemplate(writer, H, T));
  deepStrictEqual([tags(r), effectiveMetanode(r, H), applications(r, META)], [[T], META, [id("H:meta:tags#1")]]);
  deepStrictEqual([values(r, "H:meta:tags"), ownerOf(r, APPLICATION)], [retired, undefined]);
});

test("replicas that retired the same application converge on its next generation", () => {
  const [a, b] = tagged();
  run(a, (writer) => addTemplate(writer, H, T));
  sync(a, b);
  for (const [r, added] of [
    [a, U],
    [b, V],
  ] as const) {
    run(r, (writer) => {
      removeTemplate(writer, H, T);
      addTemplate(writer, H, added);
    });
  }
  sync(a, b);
  deepStrictEqual(applications(a, META), [id("H:meta:tags#1")]);
  deepStrictEqual(tags(a), tags(b));
  deepStrictEqual(new Set(tags(a)), new Set([U, V]));
});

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

test("a tag added through a referenced application lands in the shared application", () => {
  const r = referencedApplication();
  run(r, (writer) => addTemplate(writer, H, U));
  deepStrictEqual(
    [tags(r), tags(r, id("X"))],
    [
      [T, U],
      [T, U],
    ],
  );
});

test("removing the last tag through a referenced application only loses the host's occurrence of it", () => {
  const r = referencedApplication();
  run(r, (writer) => removeTemplate(writer, H, T));
  deepStrictEqual(
    [tags(r), lists(r, id("MH"), id("MX:tags")), lists(r, id("MX"), id("MX:tags")), ownerOf(r, id("MX:tags"))],
    [[], false, true, id("MX")],
  );
});

test("intentional difference from the reference export: a tag on an undone host keeping its copied pointer gets a new metanode, shows and can be removed", () => {
  const r = undoneCopy();
  const C = id("C");
  const CM = id("CM");
  const fresh = id("C:meta");
  deepStrictEqual([isPresent(r, C), metaTargets(r, C), effectiveMetanode(r, C)], [false, [CM], undefined]);

  run(r, (writer) => addTemplate(writer, C, T));
  // The reference system adds an application to the Trash-owned CM here, where nothing shows.
  deepStrictEqual([tags(r, C), hasValidTemplate(r, C), effectiveMetanode(r, C)], [[T], true, fresh]);
  deepStrictEqual([ownerOf(r, C), lists(r, H, C), ownerOf(r, fresh), metaTargets(r, C)], [trash, false, C, [fresh]]);
  deepStrictEqual([ownerOf(r, CM), isPresent(r, CM), listedNodes(r, CM)], [trash, false, []]);

  run(r, (writer) => removeTemplate(writer, C, T));
  deepStrictEqual([tags(r, C), hasValidTemplate(r, C)], [[], false]);

  history(r).undo();
  history(r).undo();
  // The new metanode's record is an allocation fact, kept and not live; the stale record is restored.
  deepStrictEqual([isPresent(r, C), metaTargets(r, C), tags(r, C)], [false, [fresh, CM], []]);
});

test("removeMetanodeIfEmpty moves an empty metanode to the top of Trash and deletes its pointer records", () => {
  const [a, b] = tagged();
  run(a, (writer) => createMetanodeIfMissing(writer, H));
  sync(a, b);
  strictEqual(
    run(b, (writer) => createMetanodeIfMissing(writer, H)),
    META,
    "the metanode found writes no second one",
  );
  deepStrictEqual(metaTargets(b), [META]);

  run(a, (writer) => removeMetanodeIfEmpty(writer, H));
  deepStrictEqual(
    [effectiveMetanode(a, H), metaTargets(a), ownerOf(a, META), listedNodes(a, trash)[0], isPresent(a, META)],
    [undefined, [], trash, META, true],
  );

  run(a, (writer) => addTemplate(writer, H, T));
  deepStrictEqual([tags(a), effectiveMetanode(a, H)], [[T], id("H:meta#1")]);
  history(a).undo();
  history(a).undo();
  deepStrictEqual([effectiveMetanode(a, H), metaTargets(a), ownerOf(a, META)], [META, [id("H:meta#1"), META], H]);
});

test("removeMetanodeIfEmpty keeps a metanode holding a tag, writing nothing", () => {
  const [r] = tagged();
  run(r, (writer) => addTemplate(writer, H, T));
  const version = versionOf(r);
  run(r, (writer) => removeMetanodeIfEmpty(writer, H));
  deepStrictEqual(versionOf(r), version);
  strictEqual(effectiveMetanode(r, H), META);
});

test("a system node is never tagged and its applications never change", () => {
  const [r] = workspace([{ name: "T", parent: "home" }]) as [Replica];
  const version = versionOf(r);
  const definition = id("supertag");
  run(r, (writer) => {
    createMetanodeIfMissing(writer, id("emptyValue"));
    addTemplate(writer, id("emptyValue"), T);
    addTemplate(writer, definition, T);
    removeTemplate(writer, definition, tags(r, definition)[0]!);
    removeMetanodeIfEmpty(writer, definition);
  });
  deepStrictEqual(versionOf(r), version);
});
