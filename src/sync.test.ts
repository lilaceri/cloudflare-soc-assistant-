import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import type { Cypher } from "./graph.ts";
import backend, { type Env } from "./index.ts";
import { type Step, startSync, syncGraph } from "./sync.ts";
import { addIncident } from "./testing/incidents.ts";

const { DB } = env as unknown as Env;

beforeEach(async () => {
  await DB.batch(["packs", "audit", "decisions", "evidence", "incidents"].map((table) => DB.prepare(`DELETE FROM ${table}`)));
  await addIncident(DB, "INC-1");
  await addIncident(DB, "INC-2");
});

/** Runs a sync against a graph that holds some incidents. Returns the names of the steps and the queries. */
async function sync(request: object, held: { id: string; revision: number }[] = []) {
  const names: string[] = [];
  const step = {
    do: (name: string, work: () => Promise<unknown>) => {
      names.push(name);
      return work();
    },
  } as Step;
  const cypher = vi.fn<Cypher>(async (statement) => (statement.includes("RETURN i.id") ? held : []));
  await syncGraph(step, cypher, DB, request);
  const copied = cypher.mock.calls.flatMap(([, p]) => (p as { rows?: { id: string }[] })?.rows?.map(({ id }) => id) ?? []);
  return { names, copied, queries: cypher.mock.calls.map(([statement]) => statement) };
}

test("a change copies only the changed incidents", async () => {
  const { copied, queries } = await sync({ incidents: ["INC-2"] });
  expect(copied).toEqual(["INC-2"]);
  expect(queries).toHaveLength(1);
});

test("the nightly check repairs gaps, removes leftovers and writes, so that Aura stays active", async () => {
  const { copied, queries } = await sync({}, [
    { id: "INC-1", revision: 1 },
    { id: "INC-9", revision: 1 },
  ]);
  expect(copied).toEqual(["INC-2"]);
  expect(queries.some((q) => q.includes("CREATE CONSTRAINT"))).toBe(true);
  expect(queries.some((q) => q.includes("DETACH DELETE") && q.includes("$ids"))).toBe(true);
  expect(queries.at(-1)).toContain("checked_at");
  expect(queries).not.toContain("MATCH (n) DETACH DELETE n");
});

test("a rebuild empties the graph and copies everything", async () => {
  const { copied, queries } = await sync({ rebuild: true });
  expect(queries).toContain("MATCH (n) DETACH DELETE n");
  expect(copied).toEqual(["INC-1", "INC-2"]);
});

test("many incidents are copied in several steps, each retried by itself", async () => {
  for (let i = 3; i <= 60; i++) await addIncident(DB, `INC-${i}`);
  const { names, copied } = await sync({ rebuild: true });
  expect(copied).toHaveLength(60);
  expect(names.filter((name) => name.startsWith("copy"))).toHaveLength(2);
  expect(new Set(names).size).toBe(names.length);
});

test("a sync starts only if there is a graph and something changed, and a failure does no harm", async () => {
  const create = vi.fn().mockRejectedValue(new Error("busy"));
  const GRAPH_SYNC = { create } as unknown as Env["GRAPH_SYNC"];
  await startSync({ GRAPH_SYNC }, ["INC-1"]);
  await startSync({ GRAPH_SYNC, NEO4J_URI: "x" }, []);
  expect(create).not.toHaveBeenCalled();
  await startSync({ GRAPH_SYNC, NEO4J_URI: "x" }, ["INC-1"]);
  expect(create).toHaveBeenCalledWith({ params: { incidents: ["INC-1"] } });
});

test("opening, changing and the nightly schedule all reach the graph", async () => {
  const create = vi.fn(async () => ({}));
  const live = { ...env, NEO4J_URI: "x", GRAPH_SYNC: { create } } as unknown as Env;
  const context = createExecutionContext();
  const body = JSON.stringify({ action: "escalate", reason: "Serious", revision: 1 });
  const request = new Request("https://api.example/api/incidents/INC-1/actions", { method: "POST", body });
  expect((await backend.fetch(request, live, context)).status).toBe(200);
  await backend.scheduled({} as ScheduledController, live);
  await waitOnExecutionContext(context);
  expect(create.mock.calls).toEqual([[{ params: { incidents: ["INC-1"] } }], [{ params: {} }]]);
});
