// Purpose: Guards outline commands: a created node is listed at its position and undone into Trash, indent moves an original's whole owned subtree to the end of the previous line while a reference beneath stays a reference, outdent lands just after the parent, a reorder to the same position writes nothing, concurrent moves to one destination read once, and Undo of a concurrently moved node returns it where the undone move found it.

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { child, id, type Replica } from "../graph/graph.test-support.ts";
import { listedNodes, occurrences } from "../graph/occurrences.ts";
import { outlineLines } from "../projection/outline.ts";
import { isPresent, ownerOf } from "../graph/presence.ts";
import { history } from "../history/history.test-support.ts";
import { insertListing } from "../store/listings.ts";
import { sync } from "../store/replicas.test-support.ts";
import { writeSupport } from "../store/records.ts";
import { command } from "../graph/graph.test-support.ts";
import { setAssociatedDataFor } from "../operations/associations.ts";
import { effectiveHolder, effectivePair } from "../graph/associations.ts";
import { nameText, writeMention } from "../store/text.ts";
import { workspace } from "../operations/operations.test-support.ts";
import { at, copyIn, listAll } from "../operations/materialize/materialize.test-support.ts";
import { children as templateChildren, nameAs } from "../projection/projection.test-support.ts";
import { supertags, tag } from "../tags/tags.test-support.ts";
import { exec, I, J, tagged, version } from "./commands.test-support.ts";
import { run } from "../history/history.test-support.ts";
import { deleteOccurrence } from "./delete.ts";
import { create, indent, move, outdent } from "./outline.ts";

const home = id("home");
const trash = id("trash");
const P = id("P");
const Owner = id("Owner");
const Peer = id("Peer");
const Target = id("Target");
const Namesake = id("Namesake");
const Deep = id("Deep");
const Leaf = id("Leaf");
const Grandchild = id("Grandchild");
const X = id("X");
const Y = id("Y");
const Q = id("Q");

const links = (r: Replica, parent: string) => occurrences(r, id(parent)).map((o) => [o.node, o.link]);

/** Lists each target under `parent` by reference, as one command. */
function reference(r: Replica, parent: string, ...targets: string[]): void {
  command(r, [], (cmd) => {
    for (const target of targets) {
      insertListing(r.store, id(parent), id(target));
    }
    writeSupport(r.store, id(parent), cmd);
  });
}

/**
 * ORIGINAL-MOVE-01: P lists Owner, Peer and Target; Owner owns Namesake and references Target; Peer
 * owns Leaf and Deep and references Namesake; Deep references Target; Namesake owns Grandchild.
 */
function originalMove(peers?: bigint[]): Replica[] {
  const rs = workspace(
    [
      { name: "P", parent: "home" },
      { name: "Owner", parent: "P" },
      { name: "Peer", parent: "P" },
      { name: "Target", parent: "P" },
      { name: "Leaf", parent: "Peer" },
      { name: "Namesake", parent: "Owner", listed: false },
      { name: "Grandchild", parent: "Namesake" },
      { name: "Deep", parent: "Peer" },
    ],
    peers,
  );
  for (const r of rs) {
    reference(r, "Owner", "Target", "Namesake");
  }
  for (const r of rs) {
    reference(r, "Peer", "Namesake");
  }
  return rs;
}

test("a created node is owned and listed at its visible position, and its Undo lists it first in Trash", () => {
  const [r] = workspace([
    { name: "a", parent: "home" },
    { name: "b", parent: "home" },
  ]);
  const created = exec(r!, create, home, 1)!;
  deepStrictEqual([listedNodes(r!, home).slice(-3), ownerOf(r!, created)], [[id("a"), created, id("b")], home]);
  history(r!).undo();
  deepStrictEqual(
    [listedNodes(r!, home).slice(-2), ownerOf(r!, created), listedNodes(r!, trash)[0]],
    [[id("a"), id("b")], trash, created],
  );
});

test("ORIGINAL-MOVE-01, MOVE-TREE-01: indent moves an original under the previous line, at its end, with its owned subtree; references under it stay references", () => {
  const [r] = originalMove();
  strictEqual(exec(r!, move, { parent: P, node: Owner }, P, 1), true);
  deepStrictEqual(listedNodes(r!, P), [Peer, Owner, Target]);
  history(r!).undo();
  strictEqual(exec(r!, indent, { parent: P, node: Peer }), true);
  strictEqual(exec(r!, indent, { parent: P, node: Owner }), false, "the first line has no previous line");
  history(r!).undo();
  strictEqual(exec(r!, move, { parent: P, node: Owner }, P, 1), true);
  strictEqual(exec(r!, indent, { parent: P, node: Owner }), true);
  deepStrictEqual(
    [listedNodes(r!, P), links(r!, "Peer"), links(r!, "Owner"), ownerOf(r!, Owner), ownerOf(r!, Grandchild)],
    [
      [Peer, Target],
      [
        [Leaf, "original"],
        [Deep, "original"],
        [Namesake, "reference"],
        [Owner, "original"],
      ],
      [
        [Target, "reference"],
        [Namesake, "original"],
      ],
      Peer,
      Namesake,
    ],
  );
  history(r!).undo();
  deepStrictEqual([listedNodes(r!, P), ownerOf(r!, Owner)], [[Peer, Owner, Target], P]);
});

test("outdent moves an occurrence to just after its parent under the grandparent; a reference stays a reference", () => {
  const [r] = originalMove();
  strictEqual(exec(r!, outdent, { parent: Peer, node: Leaf }, P), true);
  strictEqual(exec(r!, outdent, { parent: Owner, node: Target }, P), false, "the grandparent already lists it");
  strictEqual(exec(r!, outdent, { parent: Owner, node: Namesake }, Peer), false, "Peer does not list Owner");
  strictEqual(exec(r!, outdent, { parent: Peer, node: Namesake }, P), true);
  deepStrictEqual(
    [listedNodes(r!, P), ownerOf(r!, Leaf), links(r!, "P")[2], listedNodes(r!, Peer)],
    [[Owner, Peer, Namesake, Leaf, Target], P, [Namesake, "reference"], [Deep]],
  );
});

test("a move to the same position writes nothing and pushes no step", () => {
  const [r] = originalMove();
  const before = version(r!);
  deepStrictEqual(
    [exec(r!, move, { parent: P, node: Peer }, P, 1), version(r!), history(r!).canUndo()],
    [true, before, false],
  );
});

for (const peers of [
  [1n, 2n],
  [2n, 1n],
]) {
  test(`A15: two replicas moving one node to one destination read it there once, as the original (peers ${peers.join(", ")})`, () => {
    const [a, b] = workspace(
      [
        { name: "P", parent: "home" },
        { name: "X", parent: "P" },
        { name: "Y", parent: "home" },
      ],
      peers,
    );
    exec(a!, move, { parent: P, node: X }, Y);
    exec(b!, move, { parent: P, node: X }, Y);
    sync(a!, b!);
    for (const r of [a!, b!]) {
      deepStrictEqual([links(r, "Y"), listedNodes(r, P), ownerOf(r, X)], [[[X, "original"]], [], Y]);
    }
  });

  test(`H3: Undo of a node another replica moved concurrently returns it where the undone move found it, not to the other destination (peers ${peers.join(", ")})`, () => {
    const [a, b] = workspace(
      [
        { name: "P", parent: "home" },
        { name: "X", parent: "P" },
        { name: "Y", parent: "home" },
        { name: "Q", parent: "home" },
      ],
      peers,
    );
    exec(a!, move, { parent: P, node: X }, Y);
    exec(b!, move, { parent: P, node: X }, Q);
    sync(a!, b!);
    history(a!).undo();
    sync(a!, b!);
    for (const r of [a!, b!]) {
      deepStrictEqual(
        [ownerOf(r, X), links(r, "P"), links(r, "Y"), links(r, "Q")],
        [P, [[X, "original"]], [], [[X, "reference"]]],
      );
    }
  });
}

/** The document, its allocated ids and whether its history can undo, for a command that must write nothing. */
const untouched = (r: Replica) => [version(r), [...r.store.ownership.ids()].sort(), history(r).canUndo()];

test("a refused or unchanged move of a projected line, a projected outdent and a missing occurrence write nothing, before any copy exists", () => {
  const modes = ["same position", "self", "system destination", "missing occurrence", "invalid outdent path"];
  for (const mode of modes) {
    const [r] = tagged(["c"]);
    if (mode === "invalid outdent path") {
      command(r!, [child("n", "c")]);
    }
    const before = untouched(r!);
    const pictured = at(I, "c");
    const result =
      mode === "missing occurrence"
        ? exec(r!, deleteOccurrence, { parent: J, node: pictured })
        : mode === "invalid outdent path"
          ? exec(r!, outdent, { parent: pictured, node: at(I, "n", "c") }, J)
          : exec(
              r!,
              move,
              { parent: I, node: pictured },
              mode === "same position" ? I : mode === "self" ? pictured : id("supertag"),
              0,
            );
    deepStrictEqual([mode, result, untouched(r!), listedNodes(r!, I)], [mode, mode === "same position", before, []]);
  }
});

test("a real move of a projected line still materializes its copy, and Undo reverts it in one step", () => {
  const [r] = tagged(["c"], [{ name: "Y", parent: "home" }]);
  strictEqual(exec(r!, move, { parent: I, node: at(I, "c") }, id("Y")), true);
  deepStrictEqual([listedNodes(r!, id("Y")), ownerOf(r!, copyIn("c", "c"))], [[copyIn("c", "c")], id("Y")]);
  deepStrictEqual(listedNodes(r!, I), []);
  history(r!).undo();
  deepStrictEqual([listedNodes(r!, id("Y")), isPresent(r!, copyIn("c", "c"))], [[], false]);
});

test("indent refuses a tag-definition or field-definition line before copying it, and still indents under a field-use line", () => {
  for (const role of ["supertag", "fieldDefinition"]) {
    const [r] = workspace([
      { name: "P", parent: "home" },
      { name: "D", parent: "P" },
      { name: "N", parent: "P" },
    ]);
    if (role === "supertag") {
      supertags(r!, "D");
    } else {
      tag(r!, "D", ["fieldDefinition"]);
    }
    const before = untouched(r!);
    deepStrictEqual(
      [role, exec(r!, indent, { parent: id("P"), node: id("N") }), untouched(r!), ownerOf(r!, id("N"))],
      [role, false, before, id("P")],
    );
  }

  const [r] = tagged(["D", "N"]);
  supertags(r!, "D");
  deepStrictEqual(
    [exec(r!, indent, { parent: I, node: at(I, "N") }), r!.store.has(copyIn("D", "D"))],
    [false, false],
    "a projected definition is refused before it is copied",
  );

  const [s] = workspace([
    { name: "P", parent: "home" },
    { name: "F", parent: "home" },
    { name: "N", parent: "P" },
  ]);
  command(s!, [child("T", "P", { kind: "tuple", tupleDefinitionId: id("F") })]);
  strictEqual(exec(s!, indent, { parent: id("P"), node: id("N") }), false, "the first line has no previous line");
  strictEqual(exec(s!, move, { parent: id("P"), node: id("T") }, id("P"), 0), true);
  strictEqual(exec(s!, indent, { parent: id("P"), node: id("N") }), true);
  deepStrictEqual([ownerOf(s!, id("N")), listedNodes(s!, id("T"))], [id("T"), [id("N")]]);
});

test("a move whose source may not be removed, or that would put an original inside its own subtree, is refused before any copy is made", () => {
  // root never removes Schema, and the destination is a projected line that does not exist yet.
  const [protectedSource] = tagged(["R"]);
  const [cycle] = tagged(["R"]);
  templateChildren(cycle!, "R", "C");
  templateChildren(cycle!, "C", "D");
  const cases = [
    [protectedSource!, { parent: id("root"), node: id("schema") }, at(I, "R")],
    [cycle!, { parent: I, node: at(I, "R") }, at(I, "C", "R")],
    [cycle!, { parent: I, node: at(I, "R") }, at(I, "D", "R")],
  ] as const;
  for (const [r, from, to] of cases) {
    const before = untouched(r);
    deepStrictEqual([exec(r, move, from, to), untouched(r)], [false, before]);
  }
  deepStrictEqual([r2Lines(cycle!), r2Lines(protectedSource!)], [[], []]);
});

/** The stored listing of I, which a refused move leaves empty. */
const r2Lines = (r: Replica) => listedNodes(r, I);

test("a reference still moves into a node inside its target's owned subtree, since it changes no owner", () => {
  const [r] = workspace([
    { name: "A", parent: "home" },
    { name: "P", parent: "home" },
    { name: "T", parent: "P" },
    { name: "Y", parent: "T" },
  ]);
  command(r!, [], (cmd) => {
    insertListing(r!.store, id("A"), id("T"));
    writeSupport(r!.store, id("A"), cmd);
  });
  strictEqual(exec(r!, move, { parent: id("A"), node: id("T") }, id("Y")), true);
  deepStrictEqual([ownerOf(r!, id("T")), listedNodes(r!, id("A")), listedNodes(r!, id("Y"))], [id("P"), [], [id("T")]]);
});

test("an outline position names the line the node goes before, template lines included, before and after a projected line is copied", () => {
  const [r] = tagged(
    ["c"],
    [
      { name: "X", parent: "I" },
      { name: "Y", parent: "I" },
      { name: "Z", parent: "I" },
    ],
  );
  const shows = () => outlineLines(r!, I).map((line) => line.node);
  const [template] = shows();

  // Position 1 is before X, the line after the template child.
  strictEqual(exec(r!, move, { parent: I, node: id("Z") }, I, 1), true);
  deepStrictEqual(
    [listedNodes(r!, I), shows()],
    [
      [id("Z"), id("X"), id("Y")],
      [template, id("Z"), id("X"), id("Y")],
    ],
  );
  history(r!).undo();
  deepStrictEqual(shows(), [template, id("X"), id("Y"), id("Z")]);

  // The line the node already occupies is the no-op.
  const before = untouched(r!);
  deepStrictEqual([exec(r!, move, { parent: I, node: id("Z") }, I, 3), untouched(r!)], [true, before]);

  // A reorder resolves the position on the list without the node, as the primitive documents: the line
  // at position 2 there is Z, so X lands before Z.
  strictEqual(exec(r!, move, { parent: I, node: id("X") }, I, 2), true);
  deepStrictEqual(shows(), [template, id("Y"), id("X"), id("Z")]);
});

test("a node the template only shows under a destination is not a listing there, and a projected system source is an ordinary copy", () => {
  const [listed] = tagged(
    [],
    [
      { name: "P", parent: "home" },
      { name: "X", parent: "P" },
    ],
  );
  nameAs(listed!, "X", "x");
  listAll(listed!, "A", "X");
  deepStrictEqual([outlineLines(listed!, I).map((line) => line.node), listedNodes(listed!, I)], [[id("X")], []]);
  strictEqual(exec(listed!, move, { parent: id("P"), node: id("X") }, I), true);
  deepStrictEqual([ownerOf(listed!, id("X")), listedNodes(listed!, I)], [I, [id("X")]]);
  history(listed!).undo();
  deepStrictEqual([ownerOf(listed!, id("X")), listedNodes(listed!, I)], [id("P"), []]);

  const [system] = tagged(
    [],
    [
      { name: "P", parent: "home" },
      { name: "N", parent: "P" },
    ],
  );
  listAll(system!, "A", "supertag");
  const [destination] = outlineLines(system!, I);
  strictEqual(typeof destination!.node, "object");
  strictEqual(exec(system!, move, { parent: id("P"), node: id("N") }, destination!.node), true);
  deepStrictEqual(
    [ownerOf(system!, id("N")), listedNodes(system!, copyIn("doc:supertag", "doc:supertag", I))],
    [copyIn("doc:supertag", "doc:supertag", I), [id("N")]],
  );
});

test("a move refused by a holder that cannot follow, or allowed because the source mentions the node inline or the destination's holder serves another subject", () => {
  // P holds the contextual holder K for N; D already holds K2 for N, so K cannot follow.
  const [conflict] = workspace([
    { name: "P", parent: "home" },
    { name: "D", parent: "home" },
    { name: "N", parent: "P" },
    { name: "K", parent: "P", listed: false },
    { name: "K2", parent: "D", listed: false },
  ]);
  command(conflict!, [], () => {});
  run(conflict!, (writer) => {
    setAssociatedDataFor(writer, id("P"), id("N"), id("K"));
    setAssociatedDataFor(writer, id("D"), id("N"), id("K2"));
  });
  const before = untouched(conflict!);
  deepStrictEqual(
    [exec(conflict!, move, { parent: id("P"), node: id("N") }, id("D")), untouched(conflict!)],
    [false, before],
  );
  deepStrictEqual([ownerOf(conflict!, id("N")), effectiveHolder(conflict!, id("P"), id("N"))], [id("P"), id("K")]);

  // P's name mentions N inline, so no holder follows and the move is accepted.
  const [inline] = workspace([
    { name: "P", parent: "home" },
    { name: "D", parent: "home" },
    { name: "N", parent: "P" },
    { name: "K", parent: "P", listed: false },
    { name: "L", parent: "D", listed: false },
  ]);
  command(inline!, [], () => {});
  run(inline!, (writer) => {
    setAssociatedDataFor(writer, id("P"), id("N"), id("K"));
    setAssociatedDataFor(writer, id("D"), id("N"), id("L"));
    writeMention(nameText(inline!.store, id("P")), 0, id("N"));
  });
  strictEqual(exec(inline!, move, { parent: id("P"), node: id("N") }, id("D")), true);
  deepStrictEqual(
    [ownerOf(inline!, id("N")), effectivePair(inline!, id("K"))],
    [id("D"), { host: id("P"), subject: id("N") }],
  );

  // D's holder serves another subject, so it does not conflict with the holder following N.
  const [other] = workspace([
    { name: "P", parent: "home" },
    { name: "D", parent: "home" },
    { name: "N", parent: "P" },
    { name: "T", parent: "home" },
    { name: "K", parent: "P", listed: false },
    { name: "K2", parent: "D", listed: false },
  ]);
  command(other!, [], () => {});
  run(other!, (writer) => {
    setAssociatedDataFor(writer, id("P"), id("N"), id("K"));
    setAssociatedDataFor(writer, id("D"), id("T"), id("K2"));
  });
  strictEqual(exec(other!, move, { parent: id("P"), node: id("N") }, id("D")), true);
  deepStrictEqual(
    [ownerOf(other!, id("N")), effectivePair(other!, id("K"))],
    [id("D"), { host: id("D"), subject: id("N") }],
  );
});

test("a move whose source does not show the occurrence is refused from reads, with no copy and no step", () => {
  const [r] = tagged(["c"], [{ name: "P", parent: "home" }]);
  const before = untouched(r!);
  deepStrictEqual([exec(r!, move, { parent: id("P"), node: at(I, "c") }, id("home")), untouched(r!)], [false, before]);
});

test("create converts its visible position to a raw entry index, so a hidden entry left by an undone creation does not shift it", () => {
  const [r] = workspace([
    { name: "P", parent: "home" },
    { name: "A", parent: "P" },
    { name: "B", parent: "P" },
  ]);
  exec(r!, create, id("P"), 0);
  history(r!).undo();
  const made = exec(r!, create, id("P"), 1)!;
  deepStrictEqual(listedNodes(r!, id("P")), [id("A"), made, id("B")]);
  history(r!).undo();
  deepStrictEqual(listedNodes(r!, id("P")), [id("A"), id("B")]);
  history(r!).redo();
  deepStrictEqual(listedNodes(r!, id("P")), [id("A"), made, id("B")]);
});
