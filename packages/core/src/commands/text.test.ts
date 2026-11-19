// Purpose: Guards text edits: an undone first edit leaves its copy in Trash with no name and its source, Redo brings the same copy back still listed in Trash where an edit reaches it, another replica's late edit stays reachable, a write into the undone copy keeps it in Trash, an unchanged edit writes nothing, inline anchors are left to the inline commands, and a line showing an alias edits its holder.

import { deepStrictEqual, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { command, id } from "../graph/graph.test-support.ts";
import { listedNodes, occurrences } from "../graph/occurrences.ts";
import { insertListing } from "../store/listings.ts";
import { isPresent, ownerOf, sourceRead } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import { sync } from "../store/replicas.test-support.ts";
import { nameText, writeMention } from "../store/text.ts";
import { writeSupport } from "../store/records.ts";
import { at, copyIn } from "../operations/materialize/materialize.test-support.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { exec, I, named, tagged, typed, version } from "./commands.test-support.ts";
import { effectiveHolder } from "../graph/associations.ts";
import { nameAs } from "../projection/projection.test-support.ts";
import { associate } from "./commands.test-support.ts";
import { editLineText, editText } from "./text.ts";

const c = id("c");
const copy = copyIn("c", "c");
const trash = id("trash");

const trashLinks = (r: Parameters<typeof listedNodes>[0]) =>
  occurrences(r, trash).map((occurrence) => [occurrence.node, occurrence.link]);

test("A13: an undone first edit leaves its copy owned by Trash, listed first, with no name and its source; Redo brings it back still listed in Trash as a reference, where an edit edits it", () => {
  const [r] = tagged(["c"]);
  exec(r!, editText, at(I, "c"), typed("Local "));
  history(r!).undo();
  deepStrictEqual(
    [ownerOf(r!, copy), trashLinks(r!)[0], named(r!, copy), sourceRead(r!, copy), listedNodes(r!, I)],
    [trash, [copy, "original"], "", c, []],
  );

  history(r!).redo();
  deepStrictEqual(
    [ownerOf(r!, copy), listedNodes(r!, I), named(r!, copy), trashLinks(r!)[0]],
    [I, [copy], "Local c", [copy, "reference"]],
  );
  exec(r!, editText, copy, typed("Edited "));
  deepStrictEqual([ownerOf(r!, copy), listedNodes(r!, I), named(r!, copy)], [I, [copy], "Edited Local c"]);
});

for (const receivedFirst of [true, false]) {
  test(`A13: another replica's late edit of a copy stays reachable from the instance after the creator's Undo (Undo ${receivedFirst ? "after" : "before"} receiving it)`, () => {
    const [a, b] = tagged(["c"], [], [1n, 2n]);
    exec(a!, editText, at(I, "c"), typed("Local "));
    sync(a!, b!);
    exec(b!, editText, copy, typed(" B", 7));
    if (receivedFirst) {
      sync(a!, b!);
    }
    history(a!).undo();
    sync(a!, b!);
    for (const r of [a!, b!]) {
      deepStrictEqual([listedNodes(r, I), sourceRead(r, copy), named(r, copy)], [[copy], c, "c B"]);
    }
  });
}

test("A13: a write into an undone copy keeps it in Trash with its source, reading only the new text", () => {
  const [r] = tagged(["c"]);
  exec(r!, editText, at(I, "c"), typed("Local "));
  history(r!).undo();
  exec(r!, editText, copy, typed("new"));
  deepStrictEqual(
    [isPresent(r!, copy), ownerOf(r!, copy), listedNodes(r!, trash)[0], sourceRead(r!, copy), named(r!, copy)],
    [true, trash, copy, c, "new"],
  );
  deepStrictEqual(listedNodes(r!, I), []);
});

test("an edit that leaves the name unchanged writes nothing and pushes no step, a repeated format included", () => {
  const [r] = workspace([{ name: "N", parent: "home" }]);
  exec(r!, editText, id("N"), typed("abc"));
  exec(r!, editText, id("N"), [{ retain: 2, attributes: { bold: true } }]);
  const before = version(r!);
  const undo = history(r!);
  for (const edit of [[], [{ retain: 3 }], [{ insert: "" }], [{ retain: 1, attributes: { bold: true } }]]) {
    exec(r!, editText, id("N"), edit);
  }
  deepStrictEqual(version(r!), before);
  undo.undo();
  undo.undo();
  strictEqual(undo.canUndo(), false);
});

test("an edit that removes or adds an inline anchor is refused without writes", () => {
  const [r] = workspace([
    { name: "H", parent: "home" },
    { name: "T", parent: "home" },
  ]);
  command(r!, [], (cmd) => {
    nameText(r!.store, id("H")).insert(0, "ab");
    writeMention(nameText(r!.store, id("H")), 1, id("T"));
    writeSupport(r!.store, id("H"), cmd);
  });
  const before = version(r!);
  for (const edit of [
    [{ retain: 1 }, { delete: 1 }],
    [{ insert: "￼", attributes: { ref: id("T") } }],
    [{ insert: "￼" }],
    [{ retain: 1, attributes: { date: "2026-11-10" } }],
  ]) {
    throws(() => exec(r!, editText, id("H"), edit));
  }
  deepStrictEqual([version(r!), named(r!, id("H"))], [before, "a￼b"]);
});

/** D10: under root F, H lists S, which F owns; H's holder K for S is named "D10 alias before". */
function aliasedLine(alias = "D10 alias before") {
  const [r] = workspace([
    { name: "F", parent: "home" },
    { name: "S", parent: "F" },
    { name: "H", parent: "F" },
    { name: "K", parent: "H", listed: false },
  ]);
  command(r!, [], (cmd) => {
    insertListing(r!.store, id("H"), id("S"));
    writeSupport(r!.store, id("H"), cmd);
  });
  nameAs(r!, "S", "D10 S original name");
  associate(r!, "H", "S", "K");
  if (alias !== "") {
    nameAs(r!, "K", alias);
  }
  return r!;
}

const line = { parent: id("H"), node: id("S") };

test("D10: editing a reference line that shows an alias edits the holder's name; the subject, the host's children and the pair are unchanged", () => {
  const r = aliasedLine();
  strictEqual(exec(r, editLineText, line, typed(" EDIT", 16)), id("K"));
  deepStrictEqual(
    [
      named(r, id("K")),
      named(r, id("S")),
      listedNodes(r, id("H")),
      effectiveHolder(r, id("H"), id("S")),
      ownerOf(r, id("K")),
    ],
    ["D10 alias before EDIT", "D10 S original name", [id("S")], id("K"), id("H")],
  );
});

test("a reference line without a named holder edits the subject", () => {
  const r = aliasedLine("");
  exec(r, editLineText, line, typed("Edited "));
  deepStrictEqual([named(r, id("S")), named(r, id("K"))], ["Edited D10 S original name", ""]);
});

test("intentional difference: emptying the text of an aliased line is Remove alias, where the reference system leaves an unnamed holder associated", () => {
  const r = aliasedLine();
  exec(r, editLineText, line, [{ delete: 16 }]);
  deepStrictEqual(
    [effectiveHolder(r, id("H"), id("S")), named(r, id("K")), ownerOf(r, id("K")), named(r, id("S"))],
    [undefined, "", trash, "D10 S original name"],
  );
});
