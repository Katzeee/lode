// Purpose: Guards Convert to supertag and the role it sets: a kind is kept or assigned, the owner lists and owns the node, a role value's deletion keeps kind and application, the first-value field-definition rule, and the per-peer role kind across one replica's Undo.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { command, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { kindRead } from "../graph/document-type.ts";
import { ownerOf } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import type { NodeId } from "../store/node-id.ts";
import { insertListing } from "../store/listings.ts";
import { support } from "../store/facts.ts";
import { sync } from "../store/replicas.test-support.ts";
import { applications, rawTagValues } from "../tags/fold.ts";
import { isFieldDefinition, isSupertag } from "../tags/roles.ts";
import { supertags, tag } from "../tags/tags.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { exec, version } from "./commands.test-support.ts";
import { deleteOccurrence } from "./delete.ts";
import { convertToSupertag } from "./roles.ts";
import { addTag } from "./tags.ts";

const home = id("home");
const schema = id("schema");
const marker = id("supertag");
const K = id("K");
const X = id("X");
const M = id("M");

const tags = (r: Replica, host: NodeId) => rawTagValues(r, host).map((value) => value.node);

/** K, a codeblock, and X, a plain node, in Home; P in Home owns R, which Home lists by reference; supertag M. */
function nodes(peers?: bigint[]): Replica[] {
  const rs = workspace(
    [
      { name: "X", parent: "home" },
      { name: "P", parent: "home" },
      { name: "R", parent: "P" },
      { name: "M", parent: "schema" },
    ],
    peers,
  );
  for (const r of rs) {
    command(r, [{ id: K, parent: home, listed: true, kind: "codeblock" }], (cmd) => {
      insertListing(r.store, home, id("R"));
      support.write(r.store, home, cmd);
    });
  }
  supertags(rs[0]!, "M");
  for (const r of rs.slice(1)) {
    sync(rs[0]!, r);
  }
  return rs;
}

test("A3 CODE-ROLE-01: a codeblock converted to a supertag keeps its kind, gets the marker after its tag, and stays where it is", () => {
  const [r] = nodes();
  exec(r!, addTag, [K], M);
  strictEqual(exec(r!, convertToSupertag, [K], home), true);
  deepStrictEqual(
    [kindRead(r!, K), tags(r!, K), isSupertag(r!, K), ownerOf(r!, K), lists(r!, home, K)],
    ["codeblock", [M, marker], true, home, true],
  );
});

test("a plain node converted with no owner given becomes a tag definition owned and listed by Schema, its old parent keeping a reference", () => {
  const [r] = nodes();
  exec(r!, convertToSupertag, [X]);
  deepStrictEqual(
    [kindRead(r!, X), tags(r!, X), ownerOf(r!, X), listedNodes(r!, schema).at(-1), lists(r!, home, X)],
    ["tagDef", [marker], schema, X, true],
  );
  history(r!).undo();
  deepStrictEqual([kindRead(r!, X), tags(r!, X), ownerOf(r!, X), lists(r!, schema, X)], [undefined, [], home, false]);
});

test("a selected node owned elsewhere is given the focused node's owner, which already lists it", () => {
  const [r] = nodes();
  exec(r!, convertToSupertag, [X, id("R")], home);
  deepStrictEqual([ownerOf(r!, id("R")), lists(r!, id("P"), id("R")), isSupertag(r!, id("R"))], [home, true, true]);
});

test("Convert to supertag is not offered on a field definition or when a selected node is already a supertag", () => {
  const [r] = nodes();
  tag(r!, "X", ["fieldDefinition"]);
  const before = version(r!);
  deepStrictEqual(
    [exec(r!, convertToSupertag, [X], home), exec(r!, convertToSupertag, [K, M], home), version(r!)],
    [false, false, before],
  );
});

test("Convert to supertag checks every selected node: a field definition or a chat behind an ordinary focused node refuses the whole request", () => {
  const [r] = nodes();
  command(r!, [
    { id: id("F"), parent: home, listed: true, kind: "attrDef" },
    { id: id("C"), parent: home, listed: true, kind: "chat" },
  ]);
  tag(r!, "F", ["fieldDefinition"]);
  const before = version(r!);
  deepStrictEqual(
    [exec(r!, convertToSupertag, [X, id("F")], home), exec(r!, convertToSupertag, [X, id("C")], home), version(r!)],
    [false, false, before],
  );
});

test("A3 SUPERTAG-ROLE-META-DETACH-01: deleting the supertag marker keeps the kind and the attached application, which gets an empty value", () => {
  const [r] = nodes();
  exec(r!, convertToSupertag, [X], home);
  const application = applications(r!, id("X:meta"))[0]!;
  exec(r!, deleteOccurrence, { parent: application, node: marker });
  const [empty] = tags(r!, X);
  deepStrictEqual(
    [kindRead(r!, X), isSupertag(r!, X), applications(r!, id("X:meta")), listedNodes(r!, empty!), ownerOf(r!, empty!)],
    ["tagDef", false, [application], [], application],
  );
});

test("A3 the field-definition role reads the first value only: deleting the marker leaves an empty first value the next tag replaces", () => {
  const [r] = nodes();
  command(r!, [{ id: id("F"), parent: home, listed: true, kind: "attrDef" }]);
  tag(r!, "F", ["fieldDefinition"]);
  strictEqual(exec(r!, addTag, [id("F")], M), false);
  exec(r!, deleteOccurrence, { parent: id("F:meta:tags"), node: id("fieldDefinition") });
  deepStrictEqual([isFieldDefinition(r!, id("F")), kindRead(r!, id("F"))], [false, "attrDef"]);
  strictEqual(exec(r!, addTag, [id("F")], M), true);
  deepStrictEqual(tags(r!, id("F")), [M]);
  tag(r!, "X", ["M", "fieldDefinition"]);
  strictEqual(isFieldDefinition(r!, X), false);
});

test("the role kind two replicas set concurrently survives one replica's Undo", () => {
  const [a, b] = nodes();
  exec(a!, convertToSupertag, [X], home);
  exec(b!, convertToSupertag, [X], home);
  sync(a!, b!);
  history(a!).undo();
  sync(a!, b!);
  deepStrictEqual([kindRead(a!, X), kindRead(b!, X), isSupertag(a!, X)], ["tagDef", "tagDef", true]);
});
