// Purpose: Guards the inline commands: deleting a host's last mention removes the alias and trashes an owned target whatever else references it, while unlinking writes the shown caption and keeps a target another node referenced; a tuple title is not unlinked.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { effectiveHolder } from "../graph/associations.ts";
import { nameOf } from "../graph/content.ts";
import { child, command, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, lists } from "../graph/occurrences.ts";
import { ownerOf } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import { insertListing } from "../store/listings.ts";
import { writeSupport } from "../store/records.ts";
import { inlineMentions, nameText, runs, writeMention } from "../store/text.ts";
import { nameAs } from "../projection/projection.test-support.ts";
import { listAll } from "../operations/materialize/materialize.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { associate, exec, named, version } from "./commands.test-support.ts";
import { deleteText, unlink } from "./inline.ts";

const H = id("H");
const S = id("S");
const K = id("K");
const P = id("P");
const trash = id("trash");
const ANCHOR = "￼";

/** Writes `parts` as the host's name: text runs, and `@X` for a mention of node X. */
function writeName(r: Replica, host: string, parts: string[]): void {
  command(r, [], (cmd) => {
    const text = nameText(r.store, id(host));
    let index = 0;
    for (const part of parts) {
      if (part.startsWith("@")) {
        writeMention(text, index, id(part.slice(1)));
        index += 1;
      } else {
        text.insert(index, part);
        index += part.length;
      }
    }
    writeSupport(r.store, id(host), cmd);
  });
}

/** H's name is `parts`; S is named "Target" and owned by `owner`; H's holder K for S is named `alias` unless empty. */
function hosted(
  parts: string[],
  { owner = "home", alias = "Label", extra = [] as { name: string; parent?: string; listed?: boolean }[] } = {},
) {
  const [r] = workspace([
    { name: "H", parent: "home" },
    { name: "S", parent: owner, listed: owner !== "H" },
    { name: "K", parent: "H", listed: false },
    ...extra,
  ]);
  nameAs(r!, "S", "Target");
  writeName(r!, "H", parts);
  associate(r!, "H", "S", "K");
  if (alias !== "") {
    nameAs(r!, "K", alias);
  }
  return r!;
}

/** The UTF-16 offset of the host's `nth` mention anchor. */
const anchorAt = (r: Replica, host: string, nth = 0) => inlineMentions(nameOf(r, id(host)))[nth]!.index;
const range = (r: Replica, nth = 0) => ({ host: H, start: anchorAt(r, "H", nth), end: anchorAt(r, "H", nth) + 1 });

test("ALIAS-SCOPE-01: deleting one of two mentions keeps the alias; deleting the last clears the same holder into Trash while the host's block reference stays; Undo restores it", () => {
  const r = hosted(["a ", "@S", " b ", "@S"]);
  listAll(r, "H", "S");
  exec(r, deleteText, range(r, 0));
  deepStrictEqual([effectiveHolder(r, H, S), named(r, K)], [K, "Label"]);

  exec(r, deleteText, range(r, 0));
  deepStrictEqual(
    [effectiveHolder(r, H, S), named(r, K), ownerOf(r, K), listedNodes(r, trash)[0], listedNodes(r, H), ownerOf(r, S)],
    [undefined, "", trash, K, [S], id("home")],
  );
  history(r).undo();
  deepStrictEqual([effectiveHolder(r, H, S), named(r, K), ownerOf(r, K)], [K, "Label", H]);
  history(r).redo();
  deepStrictEqual([effectiveHolder(r, H, S), named(r, K)], [undefined, ""]);
});

test("live/inline-deleted: deleting the last mention of a target the host owns sends it to the top of Trash and removes the host's listing, whatever else references it", () => {
  const r = hosted(["a ", "@S"], { owner: "H", extra: [{ name: "P", parent: "home" }] });
  listAll(r, "H", "S");
  listAll(r, "P", "S");
  exec(r, deleteText, range(r));
  deepStrictEqual(
    [ownerOf(r, S), listedNodes(r, trash)[0], lists(r, H, S), lists(r, P, S), named(r, H)],
    [trash, S, false, true, "a "],
  );
});

test("deleting the last mention clears a holder with more content and keeps it associated", () => {
  const r = hosted(["@S"]);
  command(r, [child("C", "K")]);
  exec(r, deleteText, range(r));
  deepStrictEqual([effectiveHolder(r, H, S), named(r, K), ownerOf(r, K)], [K, "", H]);
});

test("deleting text that keeps every mention cleans up nothing, and an empty range writes nothing", () => {
  const r = hosted(["ab", "@S"]);
  const before = version(r);
  exec(r, deleteText, { host: H, start: 1, end: 1 });
  deepStrictEqual(version(r), before);
  exec(r, deleteText, { host: H, start: 0, end: 1 });
  deepStrictEqual([named(r, K), effectiveHolder(r, H, S), named(r, H)], ["Label", K, `b${ANCHOR}`]);
});

test("SEARCH-ALIAS-REFERENCE-REMOVE-01: unlinking the first of two mentions writes the alias text and keeps the holder; the last also clears the holder into Trash; each Undo restores one step", () => {
  const r = hosted(["😀", "@S", " and ", "@S"]);
  exec(r, unlink, range(r, 0));
  deepStrictEqual([named(r, H), effectiveHolder(r, H, S), named(r, K)], [`😀Label and ${ANCHOR}`, K, "Label"]);

  exec(r, unlink, range(r, 0));
  deepStrictEqual(
    [named(r, H), effectiveHolder(r, H, S), named(r, K), ownerOf(r, K), listedNodes(r, trash)[0], ownerOf(r, S)],
    ["😀Label and Label", undefined, "", trash, K, id("home")],
  );
  history(r).undo();
  deepStrictEqual([named(r, H), effectiveHolder(r, H, S), named(r, K)], [`😀Label and ${ANCHOR}`, K, "Label"]);
  history(r).undo();
  strictEqual(named(r, H), `😀${ANCHOR} and ${ANCHOR}`);
});

test("unlinking a mention without a named holder writes the target's name, nested mentions flattened", () => {
  const r = hosted(["@S"], { alias: "", extra: [{ name: "T", parent: "home" }] });
  nameAs(r, "T", "inner");
  writeName(r, "S", ["@T", " "]);
  exec(r, unlink, range(r));
  strictEqual(named(r, H), "inner Target");
});

test("an unlinked caption expands mentions four names deep and reads the fifth as an ellipsis, as the reference system's reader does", () => {
  for (const depth of [4, 5]) {
    const chain = ["T1", "T2", "T3", "T4", "T5"].slice(0, depth);
    const r = hosted(["@T1"], { alias: "", extra: chain.map((name) => ({ name, parent: "home" })) });
    for (const [index, node] of chain.entries()) {
      writeName(r, node, index + 1 < depth ? [`n${index + 1}`, `@${chain[index + 1]}`] : [`n${index + 1}`]);
    }
    exec(r, unlink, range(r));
    strictEqual(named(r, H), depth === 4 ? "n1n2n3n4" : "n1n2n3n4...");
  }
});

test("the unlinked caption takes the mention's own formatting, not a mark the text before it would extend", () => {
  const r = hosted(["@S"]);
  command(r, [], (cmd) => {
    nameText(r.store, H).insert(0, "b");
    nameText(r.store, H).mark({ start: 0, end: 1 }, "bold", true);
    writeSupport(r.store, H, cmd);
  });
  exec(r, unlink, range(r));
  deepStrictEqual(runs(nameOf(r, H)), [{ text: "b", bold: true }, { text: "Label" }]);
});

test("unlinking the last mention deletes an owned target nothing else referenced, and keeps one another node referenced before the edit", () => {
  for (const referenced of [false, true]) {
    const r = hosted(["@S"], { owner: "H", extra: [{ name: "P", parent: "home" }] });
    if (referenced) {
      listAll(r, "P", "S");
    }
    exec(r, unlink, range(r));
    deepStrictEqual([ownerOf(r, S), effectiveHolder(r, H, S)], [referenced ? H : trash, undefined]);
  }
});

test("unlinking keeps the alias while the host still lists the target", () => {
  const r = hosted(["@S"]);
  listAll(r, "H", "S");
  exec(r, unlink, range(r));
  deepStrictEqual([named(r, H), effectiveHolder(r, H, S), named(r, K)], ["Label", K, "Label"]);
});

test("FIELD-USE-TITLE-ALIAS-01: a tuple's title is not unlinked, and a range that is not one mention is refused, without writes", () => {
  const [r] = workspace([
    { name: "S", parent: "home" },
    { name: "F", parent: "home" },
  ]);
  command(r!, [child("T", "home", { kind: "tuple", tupleDefinitionId: id("F") })]);
  command(r!, [], (cmd) => {
    insertListing(r!.store, id("T"), S);
    writeSupport(r!.store, id("T"), cmd);
  });
  writeName(r!, "T", ["x", "@S"]);
  const before = version(r!);
  strictEqual(exec(r!, unlink, { host: id("T"), start: 1, end: 2 }), false);
  const h = hosted(["x", "@S"]);
  const unchanged = version(h);
  strictEqual(exec(h, unlink, { host: H, start: 0, end: 1 }), false);
  deepStrictEqual([version(r!), version(h)], [before, unchanged]);
});
