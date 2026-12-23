import { env } from "cloudflare:test";
import { beforeAll, expect, test } from "vitest";
import type { Env } from "./index.ts";
import { getEvidence, getIncident, LIST_LIMIT, listIncidents, readOnly } from "./queries.ts";
import testData from "./testing/test-data.sql?raw";

const { DB } = env as unknown as Env;
const FIRST = 1798020600000; // when test-1 was detected; the others follow every ten minutes
const ids = async (filter: object) => (await listIncidents(DB, filter)).incidents.map((i) => i.id);

beforeAll(async () => {
  const statements = testData.split(";\n").filter((sql) => sql.trim());
  await DB.batch(statements.map((sql) => DB.prepare(sql)));
});

test("incidents are listed newest first, with the total", async () => {
  expect(await ids({})).toEqual(["test-6", "test-5", "test-4", "test-3", "test-2", "test-1"]);
  expect(await listIncidents(DB, {})).toMatchObject({ total: 6, counts: { critical: 1, high: 1, medium: 2, low: 2 } });
});

test("the list filters by date, severity and status, alone or together", async () => {
  expect(await ids({ from: FIRST + 1, to: FIRST + 1_200_000 })).toEqual(["test-2"]);
  expect(await ids({ severity: "low" })).toEqual(["test-4", "test-2"]);
  expect(await ids({ severity: "low", status: "closed" })).toEqual(["test-4"]);
  expect(await ids({ status: "closed' OR 1=1 --" })).toEqual([]);
});

test("a long list is cut off, but the total stays exact", async () => {
  const add = DB.prepare(
    `INSERT INTO incidents (id, client_ip, attack_type, severity, score, threshold, model_version, reasons, detected_at, updated_at)
     VALUES (?, 'x', 'scanning', 'low', 1, 0, 'test-model', '[]', 5, 5)`,
  );
  await DB.batch(Array.from({ length: LIST_LIMIT + 1 }, (_, i) => add.bind(`many-${i}`)));
  const { total, incidents } = await listIncidents(DB, { to: 6 });
  expect([total, incidents.length]).toEqual([LIST_LIMIT + 1, LIST_LIMIT]);
});

test("one incident comes with its reasons and the model's evaluation", async () => {
  expect(await getIncident(DB, "test-3")).toMatchObject({
    id: "test-3",
    severity: "critical",
    reasons: [],
    evaluation: {},
    revision: 1,
  });
  expect(await getIncident(DB, "missing")).toBeNull();
});

test("an incident's requests can be read", async () => {
  const [evidence] = await getEvidence(DB, "test-3");
  expect(evidence).toMatchObject({ id: "test-ev-3", requests: [{ method: "GET", path: "/search" }] });
  expect(await getEvidence(DB, "test-1")).toEqual([]);
});

test("the read-only view answers queries and refuses every change", async () => {
  const view = readOnly(DB);
  expect((await listIncidents(view, { severity: "critical" })).total).toBeGreaterThan(0);
  const changes = [
    "UPDATE incidents SET status = 'closed'",
    " delete FROM incidents",
    "INSERT INTO chats (id) VALUES ('x')",
    "DROP TABLE incidents",
    "WITH x AS (SELECT 1) DELETE FROM incidents",
    "PRAGMA user_version = 2",
    "SELECT 1; DELETE FROM incidents",
  ];
  for (const sql of changes) expect(() => view.prepare(sql)).toThrow("read-only");
  for (const other of ["exec", "dump", "withSession"]) expect(view).not.toHaveProperty(other);
});
