import { env } from "cloudflare:test";
import { expect, test } from "vitest";
import type { Env } from "./index.ts";
import testData from "./testing/test-data.sql?raw";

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

test.each([
  ["date", "SELECT * FROM incidents WHERE detected_at >= 1 ORDER BY detected_at DESC"],
  ["client", "SELECT * FROM incidents WHERE client_ip = 'x' ORDER BY detected_at DESC"],
  ["status", "SELECT * FROM incidents WHERE status = 'new' ORDER BY detected_at DESC"],
  ["an incident's evidence", "SELECT * FROM evidence WHERE incident_id = 'x'"],
  ["an incident's decisions", "SELECT * FROM decisions WHERE incident_id = 'x' ORDER BY created_at"],
  ["a person's chats", "SELECT * FROM chats WHERE owner = 'x' ORDER BY updated_at DESC"],
  ["a chat's messages", "SELECT * FROM messages WHERE chat_id = 'x' ORDER BY id"],
])("finding records by %s uses an index and no extra sorting", async (_, sql) => {
  const { results } = await DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).all<{ detail: string }>();
  const plan = results.map((r) => r.detail).join("; ");
  expect(plan).toContain("USING INDEX");
  expect(plan).not.toContain("TEMP B-TREE");
});

test("text search finds messages by word form, and forgets deleted ones", async () => {
  await insert("chats", { id: "c-1", owner: "a", title: "t", created_at: 1, updated_at: 1 });
  await insert("messages", { id: 1, chat_id: "c-1", role: "user", content: "Was that scanner authorised?", created_at: 1 });
  await insert("messages", { id: 2, chat_id: "c-1", role: "user", content: "Show logins", created_at: 1 });
  const search = async () =>
    (await DB.prepare("SELECT rowid FROM message_search WHERE message_search MATCH 'scanners'").all()).results;
  expect(await search()).toEqual([{ rowid: 1 }]);
  await DB.prepare("DELETE FROM messages WHERE id = 1").run();
  expect(await search()).toEqual([]);
});

test("the test data loads twice without duplicates and covers every status, severity and verdict", async () => {
  const statements = testData.split(";\n").filter((sql) => sql.trim());
  for (let i = 0; i < 2; i++) await DB.batch(statements.map((sql) => DB.prepare(sql)));
  const { results } = await DB.prepare("SELECT status, severity, verdict FROM incidents WHERE id LIKE 'test-%'").all();
  const values = new Set(results.flatMap((row) => Object.values(row)));
  const severities = ["low", "medium", "high", "critical"];
  const verdicts = [null, "true_positive", "false_positive", "benign", "inconclusive"];
  expect(values).toEqual(new Set(["new", "in_progress", "escalated", "closed", ...severities, ...verdicts]));
  for (const table of ["evidence", "decisions", "messages"]) {
    expect((await DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n).toBeGreaterThan(0);
  }
});
