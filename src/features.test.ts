import assert from "node:assert/strict";
import { test } from "vitest";
import { buildWindows, FEATURES, payloadStats, type TrafficEvent, valueStats, windowFeatures } from "./features.ts";

const event = (t = 0, changes: Partial<TrafficEvent> = {}): TrafficEvent => ({
  offset_ms: t,
  client_ip: "198.18.0.1",
  method: "GET",
  path: "/",
  status: 200,
  user_agent: "Browser",
  ...changes,
});
const features = (...events: TrafficEvent[]) => {
  const row = windowFeatures(events, events.map(payloadStats));
  return Object.fromEntries(FEATURES.map((name, i) => [name, row[i]])) as Record<(typeof FEATURES)[number], number>;
};
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);
const members = (...events: TrafficEvent[]) => buildWindows(events).map((w) => w.members);

test("value is decoded before measuring", () => assert.deepEqual(valueStats("a%27+b"), [4, 2, 1, 1]));
test("empty value gives zeros", () => assert.deepEqual(valueStats(""), [0, 0, 0, 0]));
test("malformed percent encoding does not throw", () => assert.equal(valueStats("%zz%ff")[3], 2));
test("a character outside the basic plane counts once", () => assert.equal(valueStats("%F0%9F%98%80")[0], 1));
test("values are measured, not parameter names", () =>
  assert.equal(payloadStats(event(0, { query: "a_long_name=ab&x=abc" }))[0], 3));
test("a value may contain an equals sign", () => assert.equal(payloadStats(event(0, { query: "q=a=b" }))[0], 3));
test("a body without parameters is measured whole", () => assert.equal(payloadStats(event(0, { body_excerpt: "[[[[" }))[2], 4));
test("no payload gives zeros", () => assert.deepEqual(payloadStats(event()), [0, 0, 0, 0]));
test("statuses are counted", () => {
  const f = features(event(0, { status: 401 }), event(1, { status: 404 }), event(2, { status: 503 }), event(3));
  close(f.errors, Math.log1p(3));
  for (const name of ["failed_logins", "denied_or_missing", "server_errors"] as const) close(f[name], Math.log1p(1));
});
test("one failed request is not an extreme error ratio", () => assert.ok(features(event(0, { status: 404 })).error_ratio < 0.5));
test("bursts are measured within ten seconds", () =>
  close(features(...[0, 1_000, 9_999, 30_000].map((t) => event(t))).burst_10s, Math.log1p(3)));
test("artificial clues are ignored", () => {
  const clue = { ...event(), country: "BR", asn: 64513, referer: "https://shop.example/", session_id: "x" };
  assert.deepEqual(features(event()), features(clue));
});
test("regular timing has low variation", () => {
  close(features(...[0, 1000, 2000, 3000].map((t) => event(t))).gap_variation, 0);
  assert.ok(features(...[0, 10, 20, 3000].map((t) => event(t))).gap_variation > 1);
});
test("clients never share a window", () =>
  assert.deepEqual(members(event(0), event(1, { client_ip: "198.18.0.2" })), [[0], [1]]));
test("a client is scored only in hops where it sent something", () =>
  assert.deepEqual(members(event(0), event(1), event(20_000)), [
    [0, 1],
    [0, 1, 2],
  ]));
test("events older than the window are dropped", () =>
  assert.deepEqual(members(event(4_999), event(5_000), event(64_999)).at(-1), [1, 2]));
