/** A small model for tests: its score is the number of failed logins, minus 3.5 on the log scale's equivalent. */
import { FEATURES } from "../features.ts";
import type { Model } from "../score.ts";

const failedLogins = FEATURES.indexOf("failed_logins");

/** Scores 5 from four failed logins, 20 from twenty, and -5 below four. It alerts above 0. */
export const testModel: Model & { evaluation: object } = {
  version: "test",
  features: [...FEATURES],
  normal: FEATURES.map(() => 0),
  threshold: 0,
  bases: [
    {
      view: [failedLogins],
      bias: 0,
      trees: [
        {
          feature: [0, 0, 0, 0, 0],
          split: [Math.log1p(3.5), -5, Math.log1p(19.5), 5, 20],
          left: [1, -1, 3, -1, -1],
          right: [2, -1, 4, -1, -1],
        },
      ],
    },
  ],
  regression: { mean: [0, 0], scale: [1, 1], weights: [1, 0], intercept: 0 },
  evaluation: { f1: 0.5 },
};
