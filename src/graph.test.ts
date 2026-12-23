import { env } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import { takeAction } from "./actions.ts";
import { type Cypher, connect, copyIncidents, findGaps, findRelated, payloadPattern } from "./graph.ts";
import { saveMessage } from "./history.ts";
import { visitor } from "./identity.ts";
import type { Env } from "./index.ts";
import { addIncident } from "./testing/incidents.ts";

const { DB } = env as unknown as Env;
const ana = await visitor("ana");
const login = {
  NEO4J_URI: "neo4j+s://abc.databases.neo4j.io",
  NEO4J_USERNAME: "neo4j",
  NEO4J_PASSWORD: "p",
  NEO4J_DATABASE: "db1",
};

beforeEach(async () => {
  const tables = ["packs", "chat_incidents", "messages", "chats", "audit", "decisions", "evidence", "incidents"];
  await DB.batch(tables.map((table) => DB.prepare(`DELETE FROM ${table}`)));
});

test("queries go to Aura's HTTPS address with the login, and rows come back by name", async () => {
  const send = vi.fn(async () => Response.json({ data: { fields: ["id", "n"], values: [["a", 1]] } }, { status: 202 }));
  const cypher = connect(login, 100, send as unknown as typeof fetch);
  expect(await cypher?.("RETURN $x", { x: 1 })).toEqual([{ id: "a", n: 1 }]);
  const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://abc.databases.neo4j.io/db/db1/query/v2");
  expect(new Headers(init.headers).get("authorization")).toBe(`Basic ${btoa("neo4j:p")}`);
  expect(JSON.parse(init.body as string)).toEqual({ statement: "RETURN $x", parameters: { x: 1 } });
});

test("a failed query is an error that does not reveal the login", async () => {
  const send = async () => Response.json({ errors: [{ message: "bad" }] }, { status: 400 });
  const failure = await connect(login, 100, send as unknown as typeof fetch)?.("X").catch((error: Error) => error.message);
  expect(failure).toContain("bad");
  expect(failure).not.toContain(btoa("neo4j:p"));
  expect(connect({})).toBeNull();
});

test("an incident is copied with its client, types, paths, payloads, decisions and chats, but no raw requests", async () => {
  await addIncident(DB, "INC-1", { suggested_type: "SQL injection" });
  const requests = [
    {
      method: "GET",
      path: "/orders/123",
      query: "q=1%27%20OR%201%3D1--",
      status: 500,
      user_agent: "sqlmap/1.0",
      user_ref: "u-1",
    },
    { method: "GET", path: "/orders/456", query: "q=9%27%20OR%209%3D9--", status: 500, user_agent: "sqlmap/1.0" },
  ];
  await DB.prepare("UPDATE evidence SET content = ?").bind(JSON.stringify(requests)).run();
  await takeAction(DB, "INC-1", ana, { action: "close", value: "true_positive", reason: "Clear attack", revision: 1 });
  await saveMessage(DB, "chat-1", ana, "user", "Why?", ["INC-1"]);
  const cypher = vi.fn<Cypher>(async () => []);
  await copyIncidents(cypher, DB, ["INC-1", "INC-none"]);
  const { rows } = cypher.mock.calls[0][1] as { rows: object[] };
  expect(rows).toEqual([
    {
      id: "INC-1",
      revision: 2,
      client: "198.18.0.1",
      types: ["scanning", "sql injection"],
      paths: ["/orders/{n}"],
      payloads: ["{n}' or {n}={n}--"],
      agents: ["sqlmap/1.0"],
      decisions: [{ id: expect.any(String), action: "close", result: "closed as true positive", analyst: ana.name }],
      chats: ["chat-1"],
    },
  ]);
  expect(JSON.stringify(rows)).not.toContain("u-1");
});

test.each([
  ["1' OR 1=1--", "{n}' or {n}={n}--"],
  ["../../etc/passwd", "../../etc/passwd"],
  ["blue shirt", null],
  ["O'Brien", null],
  ["42", null],
])("the payload pattern of %s is %s", (value, pattern) => {
  expect(payloadPattern(value)).toBe(pattern);
});

test("the check finds missing, outdated and leftover incidents", async () => {
  for (const id of ["INC-1", "INC-2", "INC-3"]) await addIncident(DB, id);
  await DB.prepare("UPDATE incidents SET revision = 4 WHERE id = 'INC-2'").run();
  const inGraph = [
    { id: "INC-1", revision: 1 },
    { id: "INC-2", revision: 3 },
    { id: "INC-9", revision: 1 },
  ];
  expect(await findGaps(async () => inGraph, DB)).toEqual({ outdated: ["INC-2", "INC-3"], extra: ["INC-9"] });
});

test("related incidents come from the graph, with how they connect", async () => {
  await addIncident(DB, "INC-1");
  const rows = [{ id: "INC-2", links: [{ kind: "Path", name: "/admin" }] }];
  const cypher = vi.fn<Cypher>(async () => rows);
  expect(await findRelated(cypher, DB, "INC-1")).toEqual({ related: rows, source: "graph" });
  expect(cypher.mock.calls[0][0]).not.toContain("INC-1");
  expect(cypher.mock.calls[0][1]).toEqual({ id: "INC-1" });
});

test.each<[string, Cypher | null]>([
  ["is not set up", null],
  ["fails", () => Promise.reject(new Error("asleep"))],
  ["does not know the incident yet", async () => []],
])("if the graph %s, the database finds the same client and attack type", async (_, cypher) => {
  await addIncident(DB, "INC-1", { suggested_type: "XSS" });
  await addIncident(DB, "INC-2", { client_ip: "198.18.0.2", suggested_type: "XSS" });
  await addIncident(DB, "INC-3", { attack_type: "high_volume" });
  await addIncident(DB, "INC-4", { client_ip: "198.18.0.4", attack_type: "high_volume" });
  const { related, source } = await findRelated(cypher, DB, "INC-1");
  expect(source).toBe("database");
  expect(related).toEqual([
    { id: "INC-3", links: [{ kind: "Client", name: "198.18.0.1" }] },
    {
      id: "INC-2",
      links: [
        { kind: "AttackType", name: "XSS" },
        { kind: "AttackType", name: "scanning" },
      ],
    },
  ]);
});
