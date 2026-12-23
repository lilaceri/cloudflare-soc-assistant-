import { env } from "cloudflare:test";
import { expect, test } from "vitest";
import type { Env } from "./index.ts";

const { DB } = env as unknown as Env;

/** Adds a row to a table and returns nothing; throws if the database refuses it. */
async function insert(table: string, row: Record<string, unknown>): Promise<void> {
  const names = Object.keys(row);
  const sql = `INSERT INTO ${table} (${names}) VALUES (${names.map(() => "?")})`;
  await DB.prepare(sql)
    .bind(...Object.values(row))
    .run();
}

const model = { version: "1.0.0+test", threshold: 0, evaluation: "{}", created_at: 1 };
const incident = {
  id: "inc-1",
  client_ip: "198.18.0.1",
  attack_type: "path_scanning",
  severity: "high",
  score: 2.5,
  threshold: 0,
  model_version: model.version,
  reasons: "[]",
  detected_at: 1,
  updated_at: 1,
};

/** Adds the model version that the test incident refers to. */
const addModel = () =>
  DB.prepare("INSERT OR IGNORE INTO model_versions VALUES (?, ?, ?, ?)")
    .bind(...Object.values(model))
    .run();

test("every table exists", async () => {
  const { results } = await DB.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all<{ name: string }>();
  const tables = ["audit", "chats", "decisions", "evidence", "incidents", "messages", "model_versions"];
  expect(results.map((r) => r.name)).toEqual(expect.arrayContaining(tables));
});

test("a new incident starts as new, without a verdict or assignee", async () => {
  await addModel();
  await insert("incidents", incident);
  const row = await DB.prepare("SELECT status, verdict, assignee, revision, demo FROM incidents").first();
  expect(row).toEqual({ status: "new", verdict: null, assignee: null, revision: 1, demo: 0 });
});

test.each([
  ["status", "open"],
  ["severity", "urgent"],
  ["verdict", "maybe"],
  ["model_version", "missing"],
])("an incident with an unknown %s is refused", async (column, value) => {
  await addModel();
  await expect(insert("incidents", { ...incident, id: "inc-2", [column]: value })).rejects.toThrow(/constraint/i);
});

test("evidence and decisions must belong to an incident", async () => {
  await expect(
    insert("evidence", { id: "ev-1", incident_id: "missing", kind: "traffic", content: "[]", created_at: 1 }),
  ).rejects.toThrow(/constraint/i);
  const decision = { id: "d-1", incident_id: "missing", action: "note", reason: "r", analyst: "a", created_at: 1 };
  await expect(insert("decisions", decision)).rejects.toThrow(/constraint/i);
});

test("a decision needs a reason", async () => {
  await addModel();
  await insert("incidents", { ...incident, id: "inc-3" });
  const decision = { id: "d-2", incident_id: "inc-3", action: "close", reason: " ", analyst: "a", created_at: 1 };
  await expect(insert("decisions", decision)).rejects.toThrow(/constraint/i);
});

test("two audit entries cannot take the same place in one history", async () => {
  const entry = {
    subject: "inc-1",
    position: 1,
    event: "detection",
    actor: "detector",
    detail: "{}",
    created_at: 1,
    previous_hash: "",
    hash: "h",
  };
  await insert("audit", entry);
  await expect(insert("audit", entry)).rejects.toThrow(/constraint/i);
});
