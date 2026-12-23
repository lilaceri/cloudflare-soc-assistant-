import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { findTampering } from "./audit.ts";
import { findAlerts } from "./detect.ts";
import { EVIDENCE_LIMIT, saveAlerts } from "./incidents.ts";
import type { Env } from "./index.ts";
import { cleanBatch, type SentEvent } from "./ingest.ts";
import { failedLogins } from "./testing/events.ts";
import { testModel } from "./testing/model.ts";

const { DB } = env as unknown as Env;
const incidents = async () => (await DB.prepare("SELECT * FROM incidents ORDER BY id").all()).results;
const evidence = async () => (await DB.prepare("SELECT * FROM evidence").all<{ content: string }>()).results;

/** Scores traffic from `after` on and saves the alerts. */
async function detect(events: SentEvent[], after = 0, run = "run-1", now = 1_000): Promise<void> {
  const cleaned = cleanBatch(events);
  await saveAlerts(DB, testModel, run, findAlerts(testModel, cleaned, after, 600_000), cleaned, now);
}

beforeEach(async () => {
  await DB.batch(
    ["audit", "evidence", "decisions", "incidents", "model_versions"].map((table) => DB.prepare(`DELETE FROM ${table}`)),
  );
});

test("an alert becomes an incident with its reasons and model version", async () => {
  await detect(failedLogins(4));
  const [incident, ...others] = await incidents();
  expect(others).toEqual([]);
  expect(incident).toMatchObject({
    client_ip: "198.18.0.1",
    attack_type: "login_abuse",
    severity: "medium",
    status: "new",
    score: 5,
    threshold: 0,
    model_version: "test",
    run: "run-1",
    detected_at: 1_000,
  });
  expect(incident.id).toMatch(/^INC-[0-9A-F]{8}$/);
  expect(JSON.parse(incident.reasons as string)[0]).toMatchObject({ feature: "failed_logins", value: 4 });
  expect(await DB.prepare("SELECT evaluation FROM model_versions").first("evaluation")).toBe('{"f1":0.5}');
});

test("the evidence holds the client's cleaned requests", async () => {
  await detect(failedLogins(4));
  const [{ content }] = await evidence();
  expect(JSON.parse(content)).toEqual(failedLogins(4));
});

test("saving the same alerts again changes nothing", async () => {
  await detect(failedLogins(4));
  const before = [await incidents(), await evidence()];
  await detect(failedLogins(4), 0, "run-1", 2_000);
  expect([await incidents(), await evidence()]).toEqual(before);
});

test("a later, higher alert joins the open incident and raises its severity", async () => {
  await detect(failedLogins(4));
  await detect([...failedLogins(4), ...failedLogins(20, 6_000)], 5_000, "run-1", 2_000);
  expect(await incidents()).toMatchObject([{ score: 20, severity: "high", detected_at: 1_000, updated_at: 2_000 }]);
  expect(await evidence()).toHaveLength(2);
});

test("once a person has acted, alerts no longer change the severity", async () => {
  await detect(failedLogins(4));
  await DB.prepare("UPDATE incidents SET status = 'in_progress', severity = 'low'").run();
  await detect([...failedLogins(4), ...failedLogins(20, 6_000)], 5_000);
  expect(await incidents()).toMatchObject([{ score: 20, severity: "low", status: "in_progress" }]);
});

test("a new incident starts for another client, another run, or after closing", async () => {
  await detect([...failedLogins(4), ...failedLogins(4, 400, "198.18.0.2")]);
  expect(await incidents()).toHaveLength(2);
  await detect(failedLogins(4), 0, "run-2");
  expect(await incidents()).toHaveLength(3);
  await DB.prepare("UPDATE incidents SET status = 'closed'").run();
  await detect(failedLogins(4, 30_000), 25_000);
  expect(await incidents()).toHaveLength(4);
});

test("evidence stays within its limit", async () => {
  const flood = failedLogins(600).map((e) => ({ ...e, query: "a".repeat(5_000) }));
  await detect(flood);
  const size = (await evidence()).reduce((sum, row) => sum + row.content.length, 0);
  expect(size).toBeGreaterThan(EVIDENCE_LIMIT / 2);
  expect(size).toBeLessThanOrEqual(EVIDENCE_LIMIT);
});

test("a higher score clears the explanation, because its reasons have changed", async () => {
  await detect(failedLogins(4));
  await DB.prepare("UPDATE incidents SET explanation = 'Four logins failed.', suggested_type = 'Brute force'").run();
  await detect([...failedLogins(4), ...failedLogins(20, 6_000)], 5_000);
  expect(await incidents()).toMatchObject([{ explanation: null, suggested_type: null }]);
});

test("each detection is logged with its score and model version, once", async () => {
  await detect(failedLogins(4));
  await detect(failedLogins(4));
  await detect([...failedLogins(4), ...failedLogins(20, 6_000)], 5_000);
  const { results } = await DB.prepare("SELECT event, actor, detail FROM audit ORDER BY position").all<{ detail: string }>();
  expect(results).toMatchObject([
    { event: "detected", actor: "Detector" },
    { event: "score_raised", actor: "Detector" },
  ]);
  expect(results.map(({ detail }) => JSON.parse(detail))).toEqual([
    { score: 5, severity: "medium", model_version: "test" },
    { score: 20, severity: "high", model_version: "test" },
  ]);
  expect(await findTampering(DB, (await incidents())[0].id as string)).toBeNull();
});

test("scoring a round again after its incident was closed changes nothing", async () => {
  await detect(failedLogins(4));
  await DB.prepare("UPDATE incidents SET status = 'closed'").run();
  await detect(failedLogins(4));
  expect(await incidents()).toMatchObject([{ status: "closed" }]);
  expect((await DB.prepare("SELECT * FROM audit").all()).results).toHaveLength(1);
});

test("saving tells which incidents changed, for the graph", async () => {
  const cleaned = cleanBatch(failedLogins(4));
  const save = () => saveAlerts(DB, testModel, "run-1", findAlerts(testModel, cleaned, 0, 600_000), cleaned, 1_000);
  expect(await save()).toEqual([(await incidents())[0].id]);
  expect(await save()).toEqual([]);
});
