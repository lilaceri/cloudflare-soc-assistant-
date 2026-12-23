import { expect, test } from "vitest";
import { type AttackGroup, explain, findAlerts, severityOf } from "./detect.ts";
import { FEATURES } from "./features.ts";
import type { Model } from "./score.ts";
import { failedLogins, makeEvent } from "./testing/events.ts";
import { testModel } from "./testing/model.ts";

/** Returns a model whose score is 10 when a feature is above 1, and 0 otherwise. */
const modelFor = (feature: (typeof FEATURES)[number]): Model => ({
  ...testModel,
  bases: [
    {
      view: [FEATURES.indexOf(feature)],
      bias: 0,
      trees: [{ feature: [0, 0, 0], split: [1, 0, 10], left: [1, -1, -1], right: [2, -1, -1] }],
    },
  ],
});
const rowWith = (values: Partial<Record<(typeof FEATURES)[number], number>>) => FEATURES.map((name) => values[name] ?? 0);

test.each<[(typeof FEATURES)[number], AttackGroup]>([
  ["value_specials", "suspicious_input"],
  ["denied_or_missing", "scanning"],
  ["distinct_paths", "scanning"],
  ["requests", "high_volume"],
])("an alert caused by %s belongs to %s", (feature, group) => {
  expect(explain(modelFor(feature), rowWith({ [feature]: 2 })).group).toBe(group);
});

test("three failed logins mean login abuse, whatever else raised the score", () => {
  const row = (failed: number) => rowWith({ errors: 2, failed_logins: Math.log1p(failed) });
  expect(explain(modelFor("errors"), row(3)).group).toBe("login_abuse");
  expect(explain(modelFor("errors"), row(2)).group).toBe("scanning");
});

test("reasons list what raised the score, as counts next to normal ones", () => {
  const model = { ...modelFor("errors"), normal: rowWith({ errors: Math.log1p(1) }) };
  const { reasons } = explain(model, rowWith({ errors: Math.log1p(8), requests: 5 }));
  expect(reasons).toEqual([{ feature: "errors", value: 8, normal: 1, effect: 10 }]);
});

test("ratios in reasons are shown as they are", () => {
  const { reasons } = explain(modelFor("gap_variation"), rowWith({ gap_variation: 1.234 }));
  expect(reasons[0].value).toBe(1.23);
});

test.each<[AttackGroup, number, string]>([
  ["suspicious_input", 11.9, "high"],
  ["suspicious_input", 12, "critical"],
  ["login_abuse", 0, "medium"],
  ["login_abuse", 12, "high"],
  ["high_volume", 0, "medium"],
  ["scanning", 0, "low"],
  ["scanning", 12, "medium"],
])("%s with a score of %d is %s", (group, score, severity) => {
  expect(severityOf(group, score)).toBe(severity);
});

test("only windows above the threshold alert", () => {
  const events = [...failedLogins(4), makeEvent(500, { client_ip: "198.18.0.2" })];
  const alerts = findAlerts(testModel, events, 0, 5_000);
  expect(alerts).toMatchObject([{ client_ip: "198.18.0.1", end: 5_000, score: 5, group: "login_abuse", members: [0, 1, 2, 3] }]);
});

test("each window is judged once: after the last scoring round and up to this one", () => {
  const events = [...failedLogins(4), ...failedLogins(1, 6_000), ...failedLogins(1, 11_000)];
  expect(findAlerts(testModel, events, 5_000, 10_000).map((a) => a.end)).toEqual([10_000]);
});
