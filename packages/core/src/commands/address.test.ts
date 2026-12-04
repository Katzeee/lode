// Purpose: Guards command addresses: a write through a projected address materializes first and writes the copy in one undo step, for a text edit and a first tag; a NodeId is never redirected to another generation or to its copies; a target the copying never reaches is not written.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { child, command, id } from "../graph/graph.test-support.ts";
import { listedNodes } from "../graph/occurrences.ts";
import { isPresent, ownerOf, sourceRead } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import { generation } from "../store/derived-id.ts";
import { rawTagValues } from "../tags/fold.ts";
import { supertags } from "../tags/tags.test-support.ts";
import { addTemplate } from "../operations/tags.ts";
import { at, copyIn } from "../operations/materialize/materialize.test-support.ts";
import { nameKey } from "../projection/readers.ts";
import { nodeForWrite } from "./address.ts";
import { exec, I, J, named, tagged, typed } from "./commands.test-support.ts";
import { deleteOccurrence } from "./delete.ts";
import { editText } from "./text.ts";

const c = id("c");
const copy = copyIn("c", "c");

test("SOURCE-FIRST-TEXT-01: a first text edit of a projected line writes a copy owned by the instance, in one undo step, and later edits keep that copy", () => {
  const [r] = tagged(["c"]);
  strictEqual(exec(r!, editText, at(I, "c"), typed("Local ")), copy);
  deepStrictEqual(
    [listedNodes(r!, I), ownerOf(r!, copy), sourceRead(r!, copy), named(r!, copy), named(r!, c)],
    [[copy], I, c, "Local c", "c"],
  );

  exec(r!, editText, at(I, "c"), typed("more ", 6));
  exec(r!, editText, c, typed("Source "));
  deepStrictEqual(
    [listedNodes(r!, I), named(r!, copy), nameKey(r!, at(J, "c"))],
    [[copy], "Local more c", "Source c"],
    "the copy keeps its text while the unedited instance reads the source",
  );

  const undo = history(r!);
  undo.undo();
  undo.undo();
  deepStrictEqual([listedNodes(r!, I), named(r!, copy)], [[copy], "Local c"]);
  undo.undo();
  deepStrictEqual([listedNodes(r!, I), isPresent(r!, copy), undo.canUndo()], [[], false, false]);
});

test("SOURCE-FIRST-TAG-01: a first tag on a projected line tags the copy, never the source or the instance, in one undo step", () => {
  const [r] = tagged(["c"]);
  command(r!, [{ id: id("M"), listed: false }]);
  supertags(r!, "M");
  exec(r!, (writer) => addTemplate(writer, nodeForWrite(writer, at(I, "c"))!, id("M")));
  deepStrictEqual(
    [copy, c, I].map((node) => rawTagValues(r!, node).map((value) => value.node)),
    [[id("M")], [], [id("A")]],
  );
  history(r!).undo();
  deepStrictEqual([listedNodes(r!, I), isPresent(r!, copy)], [[], false]);
});

test("a NodeId is never redirected: a retired copy and the template source are each written themselves", () => {
  const [r] = tagged(["c"]);
  exec(r!, editText, at(I, "c"), typed("first "));
  exec(r!, deleteOccurrence, { parent: I, node: copy });
  const next = generation(copy, 1);
  strictEqual(exec(r!, editText, at(I, "c"), typed("second ")), next);

  exec(r!, editText, copy, typed("old "));
  exec(r!, editText, c, typed("template "));
  deepStrictEqual(
    [named(r!, copy), ownerOf(r!, copy), named(r!, next), named(r!, c)],
    ["old first c", id("trash"), "second c", "template c"],
  );
});

test("intentional difference from the reference system: a target the copying never reaches gets no copy, so the edit writes no text", () => {
  const [r] = tagged(["R"]);
  command(r!, [child("hidden", "R", { listed: false })]);
  strictEqual(exec(r!, editText, at(I, "hidden", "R"), typed("lost")), undefined);
  deepStrictEqual(
    [r!.store.has(copyIn("hidden", "R")), named(r!, id("hidden")), listedNodes(r!, I)],
    [false, "", [copyIn("R", "R")]],
  );
});
