// Purpose: Verifies deterministic supertag hue assignment, projection unwrapping, neutral journal tags, and row bullet tint priority.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NodeId, Projected } from "@lode/core";
import { resolveRowBulletHue, supertagHue, supertagHueByName } from "./supertag-hue.ts";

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

  it("intentional difference: uses the first non-neutral hue instead of segmenting marker colors for multiple tags", () => {
    const dayTag = "tag-day" as NodeId;
    const articleTag = "tag-article" as NodeId;
    const projectTag = "tag-project" as NodeId;
    const host = "node-1" as NodeId;

    assert.equal(
      resolveRowBulletHue(host, {
        isSupertag: false,
        name: [{ text: "Note" }],
        tags: [
          { node: dayTag, name: [{ text: "day" }] },
          { node: articleTag, name: [{ text: "Article" }] },
          { node: projectTag, name: [{ text: "Project" }] },
        ],
      }),
      supertagHue(articleTag, "Article"),
    );

    assert.equal(
      resolveRowBulletHue(host, {
        isSupertag: false,
        name: [{ text: "Today" }],
        tags: [{ node: dayTag, name: [{ text: "day" }] }],
      }),
      undefined,
    );

    assert.equal(
      resolveRowBulletHue(articleTag, {
        isSupertag: true,
        name: [{ text: "Article" }],
        tags: [],
      }),
      supertagHue(articleTag, "Article"),
    );
  });
});
