import { expect, test } from "vitest";
import { buildWindows, payloadStats } from "./features.ts";
import { cleanBatch } from "./ingest.ts";

/** Returns a valid login request with some fields changed. */
const sent = (changes: object = {}) => ({
  event_id: "e1",
  offset_ms: 0,
  client_ip: "198.18.0.1",
  method: "GET",
  host: "shop.example",
  path: "/",
  status: 200,
  user_agent: "Browser",
  ...changes,
});

test("a valid batch is accepted, with its payloads measured", () => {
  const event = sent({ query: "q=red+shoes" });
  expect(cleanBatch([event])).toEqual([{ ...event, payload: payloadStats(event) }]);
});

test.each([
  ["not a list", {}],
  ["an entry that is not an object", [null]],
  ["a missing field", [sent({ path: undefined })]],
  ["a field of the wrong type", [sent({ status: "200" })]],
  ["an optional field of the wrong type", [sent({ query: 5 })]],
  ["a time that is not a number", [sent({ offset_ms: Number.NaN })]],
  ["an oversized field", [sent({ query: "a".repeat(9000) })]],
  ["events out of order", [sent({ offset_ms: 2 }), sent({ offset_ms: 1 })]],
  ["too many events", Array(5001).fill(sent())],
])("a batch with %s is refused", (_, batch) => {
  expect(() => cleanBatch(batch)).toThrow(/^invalid batch: /);
});

test("fields outside the format, such as cookies and session IDs, are dropped", () => {
  const [event] = cleanBatch([sent({ session_id: "s", cookie: "c", headers: { authorization: "x" } })]);
  expect(Object.keys(event).sort()).toEqual([...Object.keys(sent()), "payload"].sort());
});

test.each([
  ["token=abc&page=2", "token=[removed]&page=2"],
  ["page=2&API_KEY=abc", "page=2&API_KEY=[removed]"],
  ["pass%77ord=abc", "pass%77ord=[removed]"],
  ["code=SAVE10", "code=SAVE10"],
])("secrets are removed from the query and body: %s", (text, cleaned) => {
  const [event] = cleanBatch([sent({ query: text, body_excerpt: text })]);
  expect([event.query, event.body_excerpt]).toEqual([cleaned, cleaned]);
});

test("secrets are removed from a referer and a JSON body", () => {
  const [event] = cleanBatch([
    sent({ referer: "https://shop.example/reset?token=abc", body_excerpt: '{"password": "a\\"b", "qty": 1}' }),
  ]);
  expect(event.referer).toBe("https://shop.example/reset?token=[removed]");
  expect(event.body_excerpt).toBe('{"password": "[removed]", "qty": 1}');
});

test("removing secrets does not change the features", () => {
  const events = [sent({ query: "token=8f3a%27--9c&page=2" }), sent({ offset_ms: 5, body_excerpt: "password=hunter2" })];
  expect(buildWindows(cleanBatch(events))).toEqual(buildWindows(events));
});
