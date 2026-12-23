import assert from "node:assert/strict";
import { test } from "vitest";
import { type BaseModel, baseScore, type Model, score } from "./score.ts";

/** One split at 0.1 on the second feature: 1 below it, 2 at or above it. */
const base: BaseModel = {
  view: [1],
  bias: 0.5,
  trees: [{ feature: [0, 0, 0], split: [Math.fround(0.1), 1, 2], left: [1, -1, -1], right: [2, -1, -1] }],
};
const model: Model = {
  version: "test",
  features: ["a", "b"],
  normal: [0, 0],
  threshold: 0,
  bases: [base, { ...base, view: [0] }],
  regression: { mean: [0, 0, 0, 0, 0], scale: [1, 1, 1, 1, 2], weights: [1, 10, 100, 1000, 10000], intercept: 7 },
};

test("a tree reads its own view of the features", () => assert.equal(baseScore(base, [9, 0]), 1.5));
test("a value equal to the split goes right, compared in single precision", () => assert.equal(baseScore(base, [0, 0.1]), 2.5));
test("scores, squares and products are weighted in the exported order", () => {
  // First base 2.5, second 1.5, so the inputs are 2.5, 1.5, 6.25, 3.75 and 2.25
  assert.equal(score(model, [0, 1]), 2.5 + 15 + 625 + 3750 + 11250 + 7);
});
test("a row of the wrong length is refused", () => assert.throws(() => score(model, [1]), /features/));
