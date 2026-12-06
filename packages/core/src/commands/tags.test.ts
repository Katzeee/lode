// Purpose: Guards the tag commands over a selection: Add tag on every selected node with offers read from the focused one, Repeat, create-and-apply and typed `#query` as one step, initialization and the entity flag, first-tag Undo, and Remove tag leaving a node without the tag unwritten.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { nameString } from "../graph/content.ts";
import { child, command, id, type Replica } from "../graph/graph.test-support.ts";
import { effectiveMetanode } from "../graph/metanode.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { kindRead } from "../graph/document-type.ts";
import { isPresent, ownerOf, sourceRead } from "../graph/presence.ts";
import { tupleValues } from "../graph/tuples.ts";
import { history } from "../history/history.test-support.ts";
import type { NodeId } from "../store/node-id.ts";
import { entity, factsHost } from "../store/facts.ts";
import { listingEntries } from "../store/listings.ts";
import { send, sync } from "../store/replicas.test-support.ts";
import { nameText } from "../store/text.ts";
import { applications, rawTagValues } from "../tags/fold.ts";
import { isSupertag } from "../tags/roles.ts";
import { supertags, tag } from "../tags/tags.test-support.ts";
import { copyId, type Projected } from "../projection/address.ts";
import { mergedList } from "../projection/merged.ts";
import { childrenOf } from "../projection/readers.ts";
import { tagBadgesAt } from "../projection/tag-reads.ts";
import { children, field, template } from "../projection/projection.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { at, copyIn, listAll } from "../operations/materialize/materialize.test-support.ts";
import { exec, I, J, named, tagged, typed, version } from "./commands.test-support.ts";
import { addTag, createAndApplyTag, removeTag, tagFromText } from "./tags.ts";
import { editText } from "./text.ts";

const X = id("X");
const Y = id("Y");
const T = id("T");
const U = id("U");
const trash = id("trash");
const schema = id("schema");

const tags = (r: Replica, host: NodeId) => rawTagValues(r, host).map((value) => value.node);

/** X and Y in Home, and the supertags T and U, on two replicas. */
function selection(peers?: bigint[]): Replica[] {
  const rs = workspace(
    [
      { name: "X", parent: "home" },
      { name: "Y", parent: "home" },
      { name: "T", parent: "schema" },
      { name: "U", parent: "schema" },
    ],
    peers,
  );
  supertags(rs[0]!, "T", "U");
  for (const other of rs.slice(1)) {
    send(rs[0]!, other);
  }
  return rs;
}

/** The listing and name of `nodes`, to compare before and after a command. */
const state = (r: Replica, nodes: NodeId[]): unknown[][] =>
  nodes.map((node): unknown[] => [listingEntries(r.store, node), nameText(r.store, node).toString()]);

/** Runs `run`, returning its result and those of `nodes` whose facts it wrote, an equal value excepted. */
function factsWrittenBy<Result>(r: Replica, nodes: NodeId[], run: () => Result): [Result, NodeId[]] {
  const written = new Set<NodeId>();
  const unsubscribe = r.store.doc.subscribe((batch) => {
    for (const event of batch.events) {
      const container = event.path[0];
      const host = typeof container === "string" ? factsHost(container) : undefined;
      if (host !== undefined) {
        written.add(host);
      }
    }
  });
  const result = run();
  unsubscribe();
  return [result, nodes.filter((node) => written.has(node))];
}

test("TAG-REPEAT-01 mixed-applied: Add tag tags every selected node, and a node already holding the tag is not written", () => {
  const [r] = selection();
  exec(r!, addTag, [Y, X], U);
  deepStrictEqual([tags(r!, X), tags(r!, Y)], [[U], [U]]);
  exec(r!, addTag, [Y], T);
  const repeated = [Y, id("Y:meta"), id("Y:meta:tags")];
  const before = state(r!, repeated);
  const [offered, written] = factsWrittenBy(r!, repeated, () => exec(r!, addTag, [X, Y], T));
  deepStrictEqual(
    [offered, tags(r!, X), tags(r!, Y), state(r!, repeated), written],
    [true, [U, T], [U, T], before, []],
  );
});

test("TAG-REPEAT-01 reversed focus: a tag the focused node holds is not offered, so the selection writes nothing", () => {
  const [r] = selection();
  exec(r!, addTag, [Y], T);
  const before = version(r!);
  strictEqual(exec(r!, addTag, [Y, X], T), false);
  deepStrictEqual([version(r!), tags(r!, X)], [before, []]);
});

test("FIELD-ROLE-01: Add tag is not offered on a field definition, which is left unwritten", () => {
  const [r] = selection();
  tag(r!, "X", ["fieldDefinition"]);
  const before = version(r!);
  strictEqual(exec(r!, addTag, [X], T), false);
  deepStrictEqual(version(r!), before);
});

test("a refused tag command on a projected line makes no copy: a tag the line holds, and a tag it lacks", () => {
  const [r] = tagged(
    ["c"],
    [
      { name: "T", parent: "schema" },
      { name: "U", parent: "schema" },
    ],
  );
  supertags(r!, "T", "U");
  tag(r!, "c", ["T"]);
  const line = at(I, "c");
  const before = version(r!);
  deepStrictEqual(
    [exec(r!, addTag, [line], T), exec(r!, removeTag, [line], U), version(r!), r!.store.has(copyId(line))],
    [false, false, before, false],
  );
  strictEqual(exec(r!, removeTag, [line], T), true);
  deepStrictEqual([tags(r!, copyId(line)), tags(r!, id("c"))], [[], [T]]);
});

test("intentional difference from the reference system: Remove tag over a selection leaves a node without the tag unwritten, where the reference detaches its empty first application", () => {
  const [r] = selection();
  exec(r!, addTag, [X], T);
  exec(r!, addTag, [Y], U);
  exec(r!, removeTag, [Y], U);
  // Y's application left the metanode keeping its empty value; Y gets a fresh one holding only an empty value.
  command(r!, [
    child("Y:meta:tags#1", "Y:meta", { kind: "tuple", tupleDefinitionId: id("tags") }),
    child("E", "Y:meta:tags#1"),
  ]);
  const untouched = [Y, id("Y:meta"), id("Y:meta:tags#1")];
  const before = state(r!, untouched);
  const [offered, written] = factsWrittenBy(r!, untouched, () => exec(r!, removeTag, [X, Y], T));
  deepStrictEqual(
    [offered, tags(r!, X), state(r!, untouched), written, applications(r!, id("Y:meta"))],
    [true, [], before, [], [id("Y:meta:tags#1")]],
  );
});

test("Remove tag of a tag no selected node holds writes nothing", () => {
  const [r] = selection();
  exec(r!, addTag, [X], T);
  const before = version(r!);
  strictEqual(exec(r!, removeTag, [X, Y], U), false);
  deepStrictEqual(version(r!), before);
});

test("TAG-CONTENT-01: Add tag sets the entity flag and Remove tag keeps it; Undo of the Add tag withdraws it", () => {
  const [r] = selection();
  exec(r!, addTag, [X], T);
  strictEqual(entity.read(r!.store, X), true);
  exec(r!, removeTag, [X], T);
  strictEqual(entity.read(r!.store, X), true);
  history(r!).undo();
  history(r!).undo();
  strictEqual(entity.read(r!.store, X), false);
});

test("the entity flag set by two replicas' concurrent Add tag survives one replica's Undo", () => {
  const [a, b] = selection();
  exec(a!, addTag, [X], T);
  exec(b!, addTag, [X], U);
  sync(a!, b!);
  history(a!).undo();
  sync(a!, b!);
  deepStrictEqual([entity.read(a!.store, X), entity.read(b!.store, X)], [true, true]);
});

test("A13: a first Add tag undone leaves its metanode and application first in Trash, without kind or children, and the host reads no metanode", () => {
  const [r] = selection();
  exec(r!, addTag, [X], T);
  history(r!).undo();
  const [meta, application] = [id("X:meta"), id("X:meta:tags")];
  deepStrictEqual(
    [
      listedNodes(r!, trash).slice(0, 2),
      [ownerOf(r!, meta), ownerOf(r!, application)],
      [kindRead(r!, meta), kindRead(r!, application)],
      [listedNodes(r!, meta), listedNodes(r!, application)],
      effectiveMetanode(r!, X),
    ],
    [[meta, application], [trash, trash], [undefined, undefined], [[], []], undefined],
  );
});

for (const received of [false, true]) {
  test(`A13: B's tag added to A's first application stays readable when A undoes ${received ? "after" : "before"} receiving it`, () => {
    const [a, b] = selection();
    exec(a!, addTag, [X], T);
    sync(a!, b!);
    exec(b!, addTag, [X, Y], U);
    if (received) {
      sync(a!, b!);
    }
    history(a!).undo();
    sync(a!, b!);
    deepStrictEqual([tags(a!, X), tags(b!, X)], [[U], [U]]);
  });
}

test("create and apply creates a named supertag listed last in Schema and tags every selected node, in one step", () => {
  const [r] = selection();
  const created = exec(r!, createAndApplyTag, [X, Y], "Project")!;
  deepStrictEqual(
    [named(r!, created), listedNodes(r!, schema).at(-1), ownerOf(r!, created), kindRead(r!, created)],
    ["Project", created, schema, "tagDef"],
  );
  deepStrictEqual([isSupertag(r!, created), tags(r!, X), tags(r!, Y)], [true, [created], [created]]);
  history(r!).undo();
  deepStrictEqual([tags(r!, X), listedNodes(r!, schema).includes(created)], [[], false]);
});

test("typed #query: choosing a tag removes the typed text and tags the host, one Undo restoring both", () => {
  const [r] = selection();
  exec(r!, editText, X, typed("note #pro"));
  strictEqual(exec(r!, tagFromText, { host: X, start: 5, end: 9 }, T), T);
  deepStrictEqual([named(r!, X), tags(r!, X)], ["note ", [T]]);
  history(r!).undo();
  deepStrictEqual([named(r!, X), tags(r!, X)], ["note #pro", []]);
  const created = exec(r!, tagFromText, { host: X, start: 5, end: 9 }, { create: "pro" })!;
  deepStrictEqual([named(r!, X), tags(r!, X), named(r!, created)], ["note ", [created], "pro"]);
});

/** Supertag A with field TF of F holding "default", and untagged I and J in Home. */
function initialized(): Replica {
  const [r] = workspace([
    { name: "I", parent: "home" },
    { name: "J", parent: "home" },
    { name: "S" },
    { name: "F", parent: "S" },
    { name: "G", parent: "S" },
  ]);
  template(r!, "A");
  field(r!, "A", "TF", "F", "default");
  return r!;
}

const fieldCopy = (instance: NodeId, tuple: string) =>
  copyId({ instance, root: id(tuple), source: id(tuple), mode: "template" });
const values = (r: Replica, tuple: NodeId) => tupleValues(r, tuple).map((value) => nameString(r, value.node));

test("A7 through Add tag: the first apply fills a default; a cleared field stays cleared on reapply after removal", () => {
  const r = initialized();
  exec(r, addTag, [I], id("A"));
  const copy = fieldCopy(I, "TF");
  deepStrictEqual(values(r, copy), ["default"]);
  exec(r, editText, tupleValues(r, copy)[0]!.node, [{ delete: 7 }]);
  exec(r, removeTag, [I], id("A"));
  exec(r, addTag, [I], id("A"));
  deepStrictEqual([values(r, copy), listedNodes(r, I)], [[""], [copy]]);
});

test("A7 DEFAULT-EXISTING-01: a default added later shows an empty field whose value takes SYS_V05 as source, until a repeated Add tag fills it", () => {
  const r = initialized();
  exec(r, addTag, [I], id("A"));
  field(r, "A", "TG", "G", "later");
  const shown = mergedList(r, I, { kind: "outline" }).find((entry) => entry.template === id("TG"))!.node as Projected;
  strictEqual(shown.mode, "emptyField");
  const written = exec(r, editText, childrenOf(r, shown)[0]!.node, typed("typed")) as NodeId;
  strictEqual(sourceRead(r, written), id("emptyValue"));
  history(r).undo();
  exec(r, addTag, [J, I], id("A"));
  deepStrictEqual(values(r, fieldCopy(I, "TG")), ["later"]);
});

test("a chat is offered no tagging: Add tag, a typed #query and the command list's Remove tag write nothing, a projected chat makes no copy", () => {
  const [r] = tagged(["c"], [{ name: "T", parent: "schema" }]);
  supertags(r!, "T");
  command(r!, [{ id: id("chat"), parent: id("home"), listed: true, kind: "chat" }]);
  command(r!, [child("cc", "A", { kind: "chat" })]);
  exec(r!, editText, id("chat"), typed("#t"));
  tag(r!, "chat", ["supertag"]);
  const before = version(r!);
  deepStrictEqual(
    [
      exec(r!, addTag, [id("chat")], T),
      exec(r!, tagFromText, { host: id("chat"), start: 0, end: 2 }, T),
      exec(r!, removeTag, [id("chat")], id("supertag")),
      exec(r!, addTag, [at(I, "cc")], T),
      version(r!),
      r!.store.has(copyId(at(I, "cc"))),
    ],
    [false, undefined, false, false, before, false],
  );
});

test("Add tag offers named supertags only, while a selected chat behind an ordinary focused node is tagged", () => {
  const [r] = selection();
  command(r!, [{ id: id("chat"), parent: id("home"), listed: true, kind: "chat" }, child("N", "schema")]);
  supertags(r!, "N");
  exec(r!, editText, id("N"), [{ delete: 1 }]);
  deepStrictEqual([exec(r!, addTag, [X], id("N")), tags(r!, X)], [false, []]);
  deepStrictEqual([exec(r!, addTag, [X, id("chat")], T), tags(r!, id("chat"))], [true, [T]]);
});

test("a typed #query tags a field definition, which the command list does not offer, and its badge removes the tag", () => {
  const [r] = selection();
  tag(r!, "X", ["fieldDefinition"]);
  exec(r!, editText, X, typed("#t"));
  strictEqual(exec(r!, addTag, [X], T), false);
  strictEqual(exec(r!, tagFromText, { host: X, start: 0, end: 2 }, T), T);
  deepStrictEqual(tags(r!, X), [id("fieldDefinition"), T]);
  strictEqual(exec(r!, removeTag, [X], T), true);
  deepStrictEqual(tags(r!, X), [id("fieldDefinition")]);
});

/**
 * Template root R in I and J's tag A, with the selected hosts C and D under R and the supertag T:
 * - `pending`: R owns the unlisted U, which owns T, so a copy of T has an owner the copying never reaches;
 * - `pending host`: U owns C too, and R lists C by reference, so C's copy is not current either;
 * - `owned`: T is owned by C's own application, so removing it from C releases its copy mid-selection.
 */
function projectedHosts(shape: "pending" | "pending host" | "owned"): Replica {
  const [r] = tagged(["R"]);
  if (shape === "pending host") {
    command(r!, [child("U", "R", { listed: false }), child("C", "U"), child("T", "U")]);
    listAll(r!, "R", "C");
  } else {
    children(r!, "R", "C", "D");
    if (shape === "owned") {
      command(
        r!,
        [
          child("MC", "C", { kind: "metanode", listed: false }),
          child("AC", "MC", { kind: "tuple", tupleDefinitionId: id("tags") }),
          child("T", "AC"),
        ],
        () => {},
        [{ host: id("C"), relation: { type: "meta", target: id("MC") } }],
      );
    } else {
      command(r!, [child("U", "R", { listed: false }), child("T", "U")]);
    }
  }
  supertags(r!, "T");
  if (shape !== "owned") {
    tag(r!, "C", ["T"]);
  }
  if (shape !== "pending host") {
    tag(r!, "D", ["T"]);
  }
  return r!;
}

for (const [shape, names] of [
  ["pending", ["C", "D"]],
  ["pending", ["D", "C"]],
  ["pending host", ["C"]],
  ["owned", ["C", "D"]],
] as const) {
  test(`Remove tag on projected hosts removes the copies the command wrote, ${shape}, selected ${names.join(", ")}, with Undo and Redo`, () => {
    const r = projectedHosts(shape);
    const hosts = names.map((name) => at(I, name, "R"));
    const [badge] = tagBadgesAt(r, hosts[0]!);
    strictEqual(exec(r, removeTag, hosts, badge!), true);
    const copies = names.map((name) => copyIn(name));
    deepStrictEqual(
      [copies.map((copy) => tags(r, copy)), names.map((name) => tags(r, id(name)))],
      [copies.map(() => []), names.map(() => [T])],
    );
    if (shape !== "owned") {
      deepStrictEqual([r.store.has(copyIn("U")), ownerOf(r, copyIn("T"))], [false, undefined]);
    }
    history(r).undo();
    deepStrictEqual(
      copies.map((copy) => isPresent(r, copy)),
      copies.map(() => false),
    );
    history(r).redo();
    deepStrictEqual(
      copies.map((copy) => tags(r, copy)),
      copies.map(() => []),
    );
  });
}
