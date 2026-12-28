// Purpose: Verifies deterministic supertag hue assignment, projection unwrapping, neutral journal tags, and row bullet tint priority.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NodeId, Projected } from "@lode/core";
import { resolveRowBulletHue, resolveRowBulletHues, supertagHue, supertagHueByName } from "./supertag-hue.ts";

describe("supertag hue assignment", () => {
  it("keeps built-in journal tags neutral and assigns stable hues to user supertags", () => {
    const dayTag = "tag-day" as NodeId;
    const taskTag = "tag-task" as NodeId;
    assert.equal(supertagHue(dayTag, "day"), undefined);
    assert.equal(supertagHue(dayTag, "Week"), undefined);
    assert.equal(supertagHueByName("month"), undefined);

    const first = supertagHue(taskTag, "Task");
    assert.notEqual(first, undefined);
    assert.equal(supertagHue(taskTag, "Renamed Task"), first);

    const projected: Projected = {
      instance: "host-1" as NodeId,
      root: taskTag,
      source: taskTag,
      mode: "template",
    };
    assert.equal(supertagHue(projected, "Task"), first);
  });

  it("returns ordered non-neutral hues (up to 4) for multi-supertag nodes and single hue for supertag definitions", () => {
    const dayTag = "tag-day" as NodeId;
    const articleTag = "tag-article" as NodeId;
    const projectTag = "tag-project" as NodeId;
    const reviewTag = "tag-review" as NodeId;
    const urgentTag = "tag-urgent" as NodeId;
    const extraTag = "tag-extra" as NodeId;
    const host = "node-1" as NodeId;

    assert.deepEqual(
      resolveRowBulletHues(host, {
        isSupertag: false,
        name: [{ text: "Note" }],
        tags: [
          { node: dayTag, name: [{ text: "day" }] },
          { node: articleTag, name: [{ text: "Article" }] },
          { node: projectTag, name: [{ text: "Project" }] },
          { node: reviewTag, name: [{ text: "Review" }] },
          { node: urgentTag, name: [{ text: "Urgent" }] },
          { node: extraTag, name: [{ text: "Extra" }] },
        ],
      }),
      [
        supertagHue(articleTag, "Article"),
        supertagHue(projectTag, "Project"),
        supertagHue(reviewTag, "Review"),
        supertagHue(urgentTag, "Urgent"),
      ],
    );

    assert.equal(
      resolveRowBulletHue(host, {
        isSupertag: false,
        name: [{ text: "Today" }],
        tags: [{ node: dayTag, name: [{ text: "day" }] }],
      }),
      undefined,
    );

    assert.deepEqual(
      resolveRowBulletHues(articleTag, {
        isSupertag: true,
        name: [{ text: "Article" }],
        tags: [],
      }),
      [supertagHue(articleTag, "Article")],
    );
  });

  it("falls back to originTag hue for untagged template/inherited rows while letting own tags take precedence", () => {
    const parentTag = "tag-parent" as NodeId;
    const childTag = "tag-child" as NodeId;
    const dayTag = "tag-day" as NodeId;
    const row = "row-1" as NodeId;

    assert.deepEqual(
      resolveRowBulletHues(row, {
        isSupertag: false,
        name: [{ text: "Inherited item" }],
        tags: [],
        originTag: { node: parentTag, name: [{ text: "Parent" }] },
      }),
      [supertagHue(parentTag, "Parent")],
    );

    assert.deepEqual(
      resolveRowBulletHues(row, {
        isSupertag: false,
        name: [{ text: "Tagged item" }],
        tags: [{ node: childTag, name: [{ text: "Child" }] }],
        originTag: { node: parentTag, name: [{ text: "Parent" }] },
      }),
      [supertagHue(childTag, "Child")],
    );

    // Neutral own tag (#day) still overrides originTag, matching reference `Gje`.
    assert.deepEqual(
      resolveRowBulletHues(row, {
        isSupertag: false,
        name: [{ text: "Neutral tagged" }],
        tags: [{ node: dayTag, name: [{ text: "day" }] }],
        originTag: { node: parentTag, name: [{ text: "Parent" }] },
      }),
      [],
    );
  });
});
