import { env } from "cloudflare:test";
import { beforeAll, expect, test } from "vitest";
import { saveMessage } from "./history.ts";
import { visitor } from "./identity.ts";
import type { Env } from "./index.ts";
import { listIncidents } from "./queries.ts";
import testData from "./testing/test-data.sql?raw";
import { dayRange, runTool, TEXT_LIMIT } from "./tools.ts";

const { DB } = env as unknown as Env;
const context = { now: new Date("2026-12-23T18:00:00Z"), timeZone: "Europe/London" };
const run = (name: string, args = {}) => runTool(DB, name, args, context);

beforeAll(async () => {
  const statements = testData.split(";\n").filter((sql) => sql.trim());
  await DB.batch(statements.map((sql) => DB.prepare(sql)));
});

test.each([
  ["today", "Europe/London", "2026-12-23T00:00:00Z", "2026-12-24T00:00:00Z"],
  ["today", "Asia/Tokyo", "2026-12-23T15:00:00Z", "2026-12-24T15:00:00Z"],
  ["yesterday", "America/New_York", "2026-12-22T05:00:00Z", "2026-12-23T05:00:00Z"],
  ["2026-10-25", "Europe/London", "2026-10-24T23:00:00Z", "2026-10-26T00:00:00Z"], // the clocks go back, so 25 hours
])("%s in %s runs from %s to %s", (day, timeZone, from, to) => {
  const range = dayRange(day, { ...context, timeZone });
  expect([new Date(range.from).toISOString(), new Date(range.to).toISOString()]).toEqual([
    from.replace("Z", ".000Z"),
    to.replace("Z", ".000Z"),
  ]);
});

test("today's incidents go to the page in full and to the LLM as a summary", async () => {
  const { text, incidents } = await run("list_incidents", { day: "today" });
  expect(incidents?.total).toBe(6);
  expect(JSON.parse(text)).toMatchObject({ total: 6, by_severity: { critical: 1, high: 1, medium: 2, low: 2 } });
  expect(JSON.parse(text).most_severe_first[0]).toMatchObject({ id: "test-3", severity: "critical", attack: "sql_injection" });
});

test("a day without incidents gives an exact zero", async () => {
  expect((await run("list_incidents", { day: "2026-01-01" })).incidents).toEqual({ total: 0, counts: {}, incidents: [] });
});

test("lists can be narrowed by severity and status, and cover all days", async () => {
  const { incidents } = await run("list_incidents", { day: "all", severity: "low", status: "closed" });
  expect(incidents?.incidents.map((i) => i.id)).toEqual(["test-4"]);
});

test("one incident is described with its reasons", async () => {
  expect(JSON.parse((await run("get_incident", { id: "test-3" })).text)).toMatchObject({
    id: "test-3",
    verdict: "true_positive",
    reasons: [],
  });
});

test("traffic is marked as untrusted", async () => {
  const { text } = await run("get_traffic", { id: "test-3" });
  expect(text).toMatch(/^UNTRUSTED TRAFFIC/);
  expect(text).toContain("GET /search?q=%27+OR+1%3D1");
});

test("metrics come from the stored evaluation", async () => {
  expect((await run("get_metrics")).text).toContain("synthetic");
});

test.each([
  ["get_incident", { id: "missing" }, "no incident"],
  ["get_traffic", {}, "no incident"],
  ["list_incidents", { day: "someday" }, "day must be"],
  ["close_incident", { id: "test-3" }, "unknown tool"],
])("%s with %o is answered with: %s", async (name, args, message) => {
  expect((await run(name, args)).text).toContain(message);
});

test("long results are shortened for the LLM", async () => {
  const requests = JSON.stringify(Array(100).fill({ method: "GET", path: `/${"a".repeat(500)}`, status: 200 }));
  await DB.prepare("INSERT INTO evidence VALUES ('long', 'test-1', 'traffic', ?, 1)").bind(requests).run();
  expect((await run("get_traffic", { id: "test-1" })).text.length).toBeLessThanOrEqual(TEXT_LIMIT);
});

test("no tool changes the database", async () => {
  const dump = async () => {
    const tables = ["incidents", "evidence", "decisions", "model_versions", "chats", "messages", "audit"];
    return JSON.stringify(
      await DB.batch(tables.map((t) => DB.prepare(`SELECT * FROM ${t}`))).then((all) => all.map((r) => r.results)),
    );
  };
  const before = await dump();
  for (const name of ["list_incidents", "get_incident", "get_traffic", "get_metrics"])
    await run(name, { id: "test-3", status: "closed" });
  expect(await dump()).toBe(before);
});

test("a very busy day is listed in full", async () => {
  const add = DB.prepare(
    `INSERT INTO incidents (id, client_ip, attack_type, severity, score, threshold, model_version, reasons, detected_at, updated_at)
     VALUES (?, '198.18.9.9', 'scanning', 'low', 1, 0, 'test-model', '[]', ?, 0)`,
  );
  const start = Date.parse("2026-12-20T12:00:00Z");
  await DB.batch(Array.from({ length: 450 }, (_, i) => add.bind(`busy-${i}`, start + i)));
  const { text, incidents } = await runTool(DB, "list_incidents", { day: "2026-12-20" }, context);
  expect(incidents?.total).toBe(450);
  expect(new Set(incidents?.incidents.map(({ id }) => id)).size).toBe(450);
  expect(text.length).toBeLessThanOrEqual(TEXT_LIMIT);
});

test("past chats can be searched, leaving out the current one, with their text marked as untrusted", async () => {
  const ana = await visitor("ana");
  await saveMessage(DB, "old-chat", ana, "user", "Is the crawler harmless?");
  await saveMessage(DB, "this-chat", ana, "user", "What did we say about the crawler?");
  const { text, chats } = await runTool(DB, "search_chats", { words: "crawler" }, { ...context, chat: "this-chat" });
  expect(chats).toMatchObject([{ id: "old-chat", title: "Is the crawler harmless?", mine: false }]);
  expect(text).toMatch(/^UNTRUSTED CHATS/);
  expect(text).toContain("Is the crawler harmless?");
  expect((await run("search_chats", { words: "zebra" })).text).toContain("No earlier chat");
});

test("a proposal is drafted for a person to confirm, and changes nothing", async () => {
  const args = { id: "test-1", action: "close", value: "false_positive", reason: "Known tester" };
  const { text, proposal } = await runTool(DB, "propose_action", args, { ...context, analyst: "Analyst 4F2A" });
  expect(proposal).toMatchObject({ incident: "test-1", action: "close", to: "closed as false positive", reason: "Known tester" });
  expect(text).toContain("Nothing changes");
  expect((await listIncidents(DB, {})).incidents.find(({ id }) => id === "test-1")).toMatchObject({ status: "new" });
  expect(await run("propose_action", { ...args, value: "" })).toMatchObject({ ending: expect.stringContaining("verdict") });
});
