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
import { support } from "../store/facts.ts";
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
import { convertToSearch } from "./search.ts";
import { create, indent, move, outdent } from "./outline.ts";
import { indentOccurrences, outdentOccurrences } from "./outline-batch.ts";
import { moveOccurrencesDown, moveOccurrencesUp } from "./outline-batch-move.ts";
import { inlineMentions } from "../store/text.ts";
import { nameOf } from "../graph/content.ts";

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
    support.write(r.store, id(parent), cmd);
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
    support.write(r!.store, id("A"), cmd);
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

test("batch indent, outdent, and move preserve sibling order in one undo step without collapsing blocked selections", () => {
  const [r] = workspace([
    { name: "P", parent: "home" },
    { name: "A", parent: "home" },
    { name: "B", parent: "home" },
    { name: "C", parent: "home" },
  ]);
  const [H, P, A, B, C] = [id("home"), id("P"), id("A"), id("B"), id("C")];

  // Selecting [P, A] at top cannot indent A under P since P itself could not indent.
  const beforeBlocked = untouched(r!);
  deepStrictEqual(
    [
      exec(r!, indentOccurrences, [
        { parent: H, node: P },
        { parent: H, node: A },
      ]),
      untouched(r!),
    ],
    [[], beforeBlocked],
  );

  // Indenting [B, A] (reversed input) normalizes sibling order and moves both under P in order [A, B].
  const indented = exec(r!, indentOccurrences, [
    { parent: H, node: B },
    { parent: H, node: A },
    { parent: H, node: A },
  ]);
  deepStrictEqual(indented, [
    { from: { parent: H, node: A }, to: { parent: P, node: A }, effect: "moved" },
    { from: { parent: H, node: B }, to: { parent: P, node: B }, effect: "moved" },
  ]);
  deepStrictEqual(
    [listedNodes(r!, H), listedNodes(r!, P)],
    [
      [P, C],
      [A, B],
    ],
  );

  // Outdenting [B, A] (reversed input) normalizes order and lands [P, A, B, C] in one step.
  const outdented = exec(r!, outdentOccurrences, [
    { at: { parent: P, node: B }, grandparent: H },
    { at: { parent: P, node: A }, grandparent: H },
  ]);
  deepStrictEqual(outdented, [
    { from: { parent: P, node: B }, to: { parent: H, node: B }, effect: "moved" },
    { from: { parent: P, node: A }, to: { parent: H, node: A }, effect: "moved" },
  ]);
  deepStrictEqual([listedNodes(r!, H), listedNodes(r!, P)], [[P, A, B, C], []]);
  history(r!).undo();
  deepStrictEqual(
    [listedNodes(r!, H), listedNodes(r!, P)],
    [
      [P, C],
      [A, B],
    ],
  );
  history(r!).redo();
  deepStrictEqual(listedNodes(r!, H), [P, A, B, C]);

  // Duplicate moveOccurrencesUp([C, C]) deduplicates and only moves C up by one slot.
  const movedC = exec(r!, moveOccurrencesUp, [
    { parent: H, node: C },
    { parent: H, node: C },
  ]);
  strictEqual(movedC.length, 1);
  deepStrictEqual(listedNodes(r!, H), [P, A, C, B]);
  history(r!).undo();
  deepStrictEqual(listedNodes(r!, H), [P, A, B, C]);

  // Moving [B, A] up crosses P as a block; moving again when flush at top is a no-op.
  strictEqual(
    exec(r!, moveOccurrencesUp, [
      { parent: H, node: B },
      { parent: H, node: A },
    ]).length,
    2,
  );
  deepStrictEqual(listedNodes(r!, H), [A, B, P, C]);
  const atTop = untouched(r!);
  deepStrictEqual(
    [
      exec(r!, moveOccurrencesUp, [
        { parent: H, node: A },
        { parent: H, node: B },
      ]),
      untouched(r!),
    ],
    [[], atTop],
  );

  // Moving [A, B] down twice crosses P then C, then stops at bottom cleanly.
  strictEqual(
    exec(r!, moveOccurrencesDown, [
      { parent: H, node: A },
      { parent: H, node: B },
    ]).length,
    2,
  );
  deepStrictEqual(listedNodes(r!, H), [P, A, B, C]);
  strictEqual(
    exec(r!, moveOccurrencesDown, [
      { parent: H, node: A },
      { parent: H, node: B },
    ]).length,
    2,
  );
  deepStrictEqual(listedNodes(r!, H), [P, C, A, B]);
  const atBottom = untouched(r!);
  deepStrictEqual(
    [
      exec(r!, moveOccurrencesDown, [
        { parent: H, node: A },
        { parent: H, node: B },
      ]),
      untouched(r!),
    ],
    [[], atBottom],
  );
  history(r!).undo();
  deepStrictEqual(listedNodes(r!, H), [P, A, B, C]);
});

test("indent into a collapsed reference creates a local inline-ref wrapper without mutating the referenced original", () => {
  const [r] = workspace([
    { name: "Origin", parent: "home" },
    { name: "Target", parent: "Origin" },
    { name: "Host", parent: "home" },
    { name: "X", parent: "Host" },
    { name: "Y", parent: "Host" },
  ]);
  const [Target, Host, X, Y] = [id("Target"), id("Host"), id("X"), id("Y")];
  // List Target as a reference before X and Y under Host.
  insertListing(r!.store, Host, Target, 0);
  r!.store.doc.commit();
  deepStrictEqual(listedNodes(r!, Host), [Target, X, Y]);

  // Indent [X, Y] under collapsed reference Target -> creates one local wrapper mentioning Target and moves X, Y into it.
  const moved = exec(r!, indentOccurrences, [
    { at: { parent: Host, node: X }, above: Target, aboveExpanded: false },
    { at: { parent: Host, node: Y }, above: X },
  ]);
  strictEqual(moved.length, 2);
  const wrapper = moved[0]!.to.parent;
  strictEqual(moved[1]!.to.parent, wrapper);
  // Target original was never modified!
  deepStrictEqual(listedNodes(r!, Target), []);
  // Wrapper replaced Target in Host, mentions Target inline, and owns X and Y.
  deepStrictEqual(listedNodes(r!, Host), [wrapper]);
  deepStrictEqual(listedNodes(r!, wrapper as typeof Target), [X, Y]);
  strictEqual(ownerOf(r!, X), wrapper);
  strictEqual(ownerOf(r!, Y), wrapper);
  deepStrictEqual(
    inlineMentions(nameOf(r!, wrapper as typeof Target)).map((m) => m.target),
    [Target],
  );

  // Single Undo restores Target reference and X, Y directly under Host.
  history(r!).undo();
  deepStrictEqual(listedNodes(r!, Host), [Target, X, Y]);
  strictEqual(ownerOf(r!, X), Host);
});

test("collapsed reference indent refuses alias/listing conflict before any write, allocation, or Undo step", () => {
  const [r] = workspace([
    { name: "Origin", parent: "home" },
    { name: "T", parent: "Origin" },
    { name: "Host", parent: "home" },
    { name: "X", parent: "Host" },
    { name: "HolderT", parent: "Host", listed: false },
    { name: "HolderHostX", parent: "Host", listed: false },
    { name: "HolderTX", parent: "HolderT", listed: false },
  ]);
  const [T, Host, X, HolderT, HolderHostX, HolderTX] = [
    id("T"),
    id("Host"),
    id("X"),
    id("HolderT"),
    id("HolderHostX"),
    id("HolderTX"),
  ];
  insertListing(r!.store, Host, T, 0);
  insertListing(r!.store, HolderT, X, 0);
  r!.store.doc.commit();
  run(r!, (w) => {
    setAssociatedDataFor(w, Host, T, HolderT);
    setAssociatedDataFor(w, Host, X, HolderHostX);
    setAssociatedDataFor(w, HolderT, X, HolderTX);
  });
  const beforeVersion = untouched(r!);
  const beforeIds = [...r!.store.ownership.ids()].sort();

  const moved = exec(r!, indentOccurrences, [{ at: { parent: Host, node: X }, above: T, aboveExpanded: false }]);
  deepStrictEqual(moved, []);
  deepStrictEqual(listedNodes(r!, Host), [T, X]);
  strictEqual(effectiveHolder(r!, Host, T), HolderT);
  strictEqual(effectiveHolder(r!, Host, X), HolderHostX);
  strictEqual(effectiveHolder(r!, HolderT, X), HolderTX);
  deepStrictEqual([...r!.store.ownership.ids()].sort(), beforeIds);
  deepStrictEqual(untouched(r!), beforeVersion);
});

test("filtered indent honors above: null on first visible row and explicit above on later selected siblings", () => {
  const [r] = workspace([
    { name: "Hidden", parent: "home" },
    { name: "A", parent: "home" },
    { name: "B", parent: "home" },
    { name: "C", parent: "home" },
  ]);
  const [H, Hidden, A, B, C] = [id("home"), id("Hidden"), id("A"), id("B"), id("C")];
  // Hidden is filtered out; selecting [A, C] passes above: null for A and above: B for C.
  const moved = exec(r!, indentOccurrences, [
    { at: { parent: H, node: A }, above: null },
    { at: { parent: H, node: C }, above: B },
  ]);
  deepStrictEqual(moved, [{ from: { parent: H, node: C }, to: { parent: B, node: C }, effect: "moved" }]);
  deepStrictEqual(listedNodes(r!, Hidden), []);
  deepStrictEqual(listedNodes(r!, B), [C]);
  deepStrictEqual(listedNodes(r!, H), [Hidden, A, B]);
});

test("outdentOccurrences resolves conflicting grandparents for one occurrence deterministically independent of input order", () => {
  for (const refFirst of [false, true]) {
    const [r] = workspace([
      { name: "G1", parent: "home" },
      { name: "G2", parent: "home" },
      { name: "P", parent: "G1" },
      { name: "X", parent: "P" },
    ]);
    const [G1, G2, P, X] = [id("G1"), id("G2"), id("P"), id("X")];
    insertListing(r!.store, G2, P, 0);
    r!.store.doc.commit();

    const targets = refFirst
      ? [
          { at: { parent: P, node: X }, grandparent: G2 },
          { at: { parent: P, node: X }, grandparent: G1 },
        ]
      : [
          { at: { parent: P, node: X }, grandparent: G1 },
          { at: { parent: P, node: X }, grandparent: G2 },
        ];
    const moved = exec(r!, outdentOccurrences, targets);
    deepStrictEqual(moved, [{ from: { parent: P, node: X }, to: { parent: G1, node: X }, effect: "moved" }]);
    strictEqual(ownerOf(r!, X), G1);
    deepStrictEqual(listedNodes(r!, G1), [P, X]);
    deepStrictEqual(listedNodes(r!, G2), [P]);
  }
});

test("live-search indent/outdent guards: refuses indent into/under search and outdent into search, while outdenting from search reports effect: referenced", () => {
  const [r] = workspace([
    { name: "S", parent: "home" },
    { name: "N", parent: "home" },
    { name: "Child", parent: "N" },
  ]);
  const [H, S, N, Child] = [id("home"), id("S"), id("N"), id("Child")];
  strictEqual(exec(r!, convertToSearch, { parent: H, node: S }, { type: "empty" }, "Search"), S);
  // Add an owned child OwnX under live search S and list N as a child under S to test real grandparent path.
  const OwnX = exec(r!, create, S)!;
  insertListing(r!.store, S, N);
  r!.store.doc.commit();

  const before = untouched(r!);
  deepStrictEqual(
    [
      exec(r!, indent, { parent: H, node: N }),
      exec(r!, indentOccurrences, [{ parent: H, node: N }]),
      // Outdenting Child (under N, which IS listed under live-search grandparent S) into S is refused!
      exec(r!, outdent, { parent: N, node: Child }, S),
      untouched(r!),
    ],
    [false, [], false, before],
  );

  // Outdenting OwnX from live-search parent S into normal grandparent H adds a reference with effect: "referenced".
  const res = exec(r!, outdentOccurrences, [{ at: { parent: S, node: OwnX }, grandparent: H }]);
  deepStrictEqual(res, [{ from: { parent: S, node: OwnX }, to: { parent: H, node: OwnX }, effect: "referenced" }]);
  strictEqual(ownerOf(r!, OwnX), S);
  deepStrictEqual(listedNodes(r!, S), [OwnX, N]);
  deepStrictEqual(listedNodes(r!, H), [S, OwnX, N]);
});

test("moveOccurrencesUp/Down with explicit visible neighbor skips hidden siblings for multi-select blocks in one Undo step", () => {
  const [r] = workspace([
    { name: "A", parent: "home" },
    { name: "Hidden", parent: "home" },
    { name: "B", parent: "home" },
    { name: "C", parent: "home" },
  ]);
  const [H, A, Hidden, B, C] = [id("home"), id("A"), id("Hidden"), id("B"), id("C")];

  // Move multi-selected [B, C] up past visible predecessor A (skipping Hidden between A and B).
  const up = exec(r!, moveOccurrencesUp, [
    { at: { parent: H, node: B }, neighbor: A },
    { at: { parent: H, node: C }, neighbor: B },
  ]);
  strictEqual(up.length, 2);
  deepStrictEqual(listedNodes(r!, H), [B, C, A, Hidden]);

  // Single undo restores original order.
  r!.undo.undo();
  deepStrictEqual(listedNodes(r!, H), [A, Hidden, B, C]);

  // Top visible block [A] with neighbor: null is blocked (does not swap with hidden siblings).
  deepStrictEqual(exec(r!, moveOccurrencesUp, [{ at: { parent: H, node: A }, neighbor: null }]), []);

  // Move [A] down past visible next sibling B (skipping Hidden).
  const down = exec(r!, moveOccurrencesDown, [{ at: { parent: H, node: A }, neighbor: B }]);
  strictEqual(down.length, 1);
  deepStrictEqual(listedNodes(r!, H), [Hidden, B, A, C]);
});
