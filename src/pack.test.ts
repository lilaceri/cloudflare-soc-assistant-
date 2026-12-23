import { env } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import { takeAction } from "./actions.ts";
import { answer } from "./assistant.ts";
import type { Cypher } from "./graph.ts";
import { visitor } from "./identity.ts";
import type { Env } from "./index.ts";
import { getPack, PACK_LIMIT, preparePack } from "./pack.ts";
import { fakeAi } from "./testing/ai.ts";
import { addIncident } from "./testing/incidents.ts";
import { runTool } from "./tools.ts";

const { DB } = env as unknown as Env;
const ana = await visitor("ana");
const cypher = vi.fn<Cypher>(async () => [{ id: "INC-2", links: [{ kind: "Path", name: "/admin" }] }]);

beforeEach(async () => {
  vi.clearAllMocks();
  await DB.batch(["packs", "audit", "decisions", "evidence", "incidents"].map((table) => DB.prepare(`DELETE FROM ${table}`)));
  await addIncident(DB, "INC-1", { reasons: '[{"feature":"errors","value":9,"normal":0,"effect":2}]' });
  await addIncident(DB, "INC-2");
  await takeAction(DB, "INC-2", ana, { action: "close", value: "benign", reason: "Our own scanner", revision: 1 });
});

test("the pack holds reasons, decisions, related incidents with their verdicts, and untrusted traffic", async () => {
  await takeAction(DB, "INC-1", ana, { action: "note", reason: "Looking into it", revision: 1 });
  const pack = (await getPack(DB, cypher, "INC-1")) as string;
  for (const text of [
    "errors",
    "Looking into it",
    "INC-2",
    "/admin",
    "benign",
    "Our own scanner",
    "UNTRUSTED TRAFFIC",
    "GET /admin",
  ])
    expect(pack).toContain(text);
  expect(pack.length).toBeLessThanOrEqual(PACK_LIMIT);
  expect(await getPack(DB, cypher, "INC-none")).toBeNull();
});

test("a very large incident still fits", async () => {
  await DB.prepare("UPDATE evidence SET content = ?")
    .bind(JSON.stringify(Array(100).fill({ method: "GET", path: `/${"x".repeat(900)}`, status: 200 })))
    .run();
  expect((await getPack(DB, cypher, "INC-1"))?.length).toBeLessThanOrEqual(PACK_LIMIT);
});

test("the graph is asked once, until the incident changes, but statuses are always current", async () => {
  await preparePack(DB, cypher, "INC-1");
  await getPack(DB, cypher, "INC-1");
  expect(cypher).toHaveBeenCalledTimes(1);
  await takeAction(DB, "INC-2", ana, { action: "reopen", reason: "Second look", revision: 2 });
  expect(await getPack(DB, cypher, "INC-1")).toContain("Second look");
  expect(cypher).toHaveBeenCalledTimes(1);
  await takeAction(DB, "INC-1", ana, { action: "note", reason: "New fact", revision: 1 });
  await getPack(DB, cypher, "INC-1");
  expect(cypher).toHaveBeenCalledTimes(2);
});

test("the LLM gets the pack with the question when an incident is open", async () => {
  const { ai, inputs } = fakeAi(["Because."], ["Hi"]);
  const context = { now: new Date(), timeZone: "UTC", cypher };
  for await (const _ of answer(ai, DB, [{ role: "user", content: "Why?" }], context, "INC-1"));
  for await (const _ of answer(ai, DB, [{ role: "user", content: "Hello" }], context));
  const { role, content } = inputs[0].messages.at(-1);
  expect(role).toBe("user");
  expect(content).toContain("UNTRUSTED TRAFFIC");
  expect(content).toMatch(/Question: Why\?$/);
  expect(inputs[1].messages.at(-1).content).toBe("Hello");
});

test("the tool names related incidents, how they connect and how they were judged", async () => {
  const context = { now: new Date(), timeZone: "UTC", cypher };
  const { text, incidents } = await runTool(DB, "find_related", { id: "INC-1" }, context);
  for (const part of ["INC-2", "/admin", "closed", "benign", "Our own scanner"]) expect(text).toContain(part);
  expect(incidents).toMatchObject({ total: 1, incidents: [{ id: "INC-2", status: "closed" }] });
  const simple = await runTool(DB, "find_related", { id: "INC-1" }, { ...context, cypher: null });
  expect(simple.text).toContain("simpler match");
  expect((await runTool(DB, "find_related", { id: "INC-none" }, context)).text).toContain("no incident");
});
