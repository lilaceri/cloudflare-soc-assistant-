import { env, SELF } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { draftAction, getTimeline, rejectProposal, takeAction } from "./actions.ts";
import { addToLog, findTampering } from "./audit.ts";
import { visitor } from "./identity.ts";
import type { Env } from "./index.ts";
import { getIncident } from "./queries.ts";
import type { ActionRequest } from "./shared.ts";
import { addIncident } from "./testing/incidents.ts";

const { DB } = env as unknown as Env;
const [ana, ben] = await Promise.all([visitor("ana"), visitor("ben")]);
const decisions = async () => (await DB.prepare("SELECT * FROM decisions ORDER BY created_at, rowid").all()).results;

/** Makes a change to INC-1 as it is now. */
async function act(action: ActionRequest["action"], value?: string, reason = "Because", person = ana) {
  const { revision } = (await getIncident(DB, "INC-1")) as { revision: number };
  return takeAction(DB, "INC-1", person, { action, value, reason, revision });
}

beforeEach(async () => {
  const tables = ["audit", "decisions", "evidence", "incidents"];
  await DB.batch(tables.map((table) => DB.prepare(`DELETE FROM ${table}`)));
  await addIncident(DB, "INC-1");
});

test.each<[ActionRequest["action"], string | undefined, object]>([
  ["assign", undefined, { status: "in_progress", assignee: ana.name }],
  ["verdict", "benign", { status: "in_progress", verdict: "benign" }],
  ["severity", "high", { status: "in_progress", severity: "high" }],
  ["note", undefined, { status: "in_progress" }],
  ["escalate", undefined, { status: "escalated" }],
  ["close", "false_positive", { status: "closed", verdict: "false_positive" }],
])("%s changes a new incident and is recorded with the analyst's name", async (action, value, expected) => {
  expect(await act(action, value, "A good reason")).toMatchObject({ ...expected, revision: 2 });
  expect(await decisions()).toMatchObject([
    { incident_id: "INC-1", action, reason: "A good reason", analyst: ana.name, llm_drafted: 0 },
  ]);
  const [entry] = await getTimeline(DB, "INC-1", ben);
  expect(entry).toMatchObject({ event: action, actor: ana.name, detail: { reason: "A good reason" } });
  expect(await findTampering(DB, "INC-1")).toBeNull();
});

test("closing needs a verdict, unless there is one already", async () => {
  await expect(act("close")).rejects.toThrow("verdict");
  await act("verdict", "true_positive");
  expect(await act("close")).toMatchObject({ status: "closed", verdict: "true_positive" });
});

test("a closed incident can only be reopened or given a note", async () => {
  await act("close", "benign");
  for (const action of ["assign", "escalate", "close"] as const) await expect(act(action, "benign")).rejects.toThrow("reopen");
  expect(await act("note", undefined, "For the record")).toMatchObject({ status: "closed" });
  expect(await act("reopen")).toMatchObject({ status: "in_progress" });
  await expect(act("reopen")).rejects.toThrow("not closed");
});

test.each<[string, Partial<ActionRequest>]>([
  ["reason", { reason: "  " }],
  ["reason", { reason: "x".repeat(1_001) }],
  ["reason", { reason: undefined }],
  ["action", { action: "delete" as "note" }],
  ["verdict", { action: "verdict", value: "guilty" }],
  ["severity", { action: "severity", value: "urgent" }],
  ["already", { action: "severity", value: "low" }],
])("a change with a wrong %s is refused", async (message, wrong) => {
  const request = { action: "note", reason: "ok", revision: 1, ...wrong } as ActionRequest;
  await expect(takeAction(DB, "INC-1", ana, request)).rejects.toThrow(message);
  expect(await decisions()).toEqual([]);
});

test("a change is refused if the incident altered since it was viewed", async () => {
  await act("note");
  const outdated = takeAction(DB, "INC-1", ben, { action: "escalate", reason: "Late", revision: 1 });
  await expect(outdated).rejects.toMatchObject({ status: 409 });
  expect(await decisions()).toHaveLength(1);
});

test("of two changes at the same moment, only one is made", async () => {
  const both = [ana, ben].map((person) => takeAction(DB, "INC-1", person, { action: "assign", reason: "Mine", revision: 1 }));
  const results = await Promise.allSettled(both);
  expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await decisions()).toHaveLength(1);
  expect(await findTampering(DB, "INC-1")).toBeNull();
});

test("a draft shows the exact change without making it", async () => {
  const draft = await draftAction(DB, "INC-1", ana.name, { action: "close", value: "benign", reason: "Known scanner" });
  expect(draft).toMatchObject({
    incident: "INC-1",
    action: "close",
    value: "benign",
    from: "new",
    to: "closed as benign",
    reason: "Known scanner",
    revision: 1,
    evidence: ["INC-1-1"],
  });
  expect(await getIncident(DB, "INC-1")).toMatchObject({ status: "new", revision: 1 });
  await expect(draftAction(DB, "INC-1", ana.name, { action: "close", reason: "x" })).rejects.toThrow("verdict");
  await expect(draftAction(DB, "INC-none", ana.name, { action: "note", reason: "x" })).rejects.toThrow("no incident");
});

test("a confirmed proposal is marked as drafted by the LLM, and a rejected one is logged", async () => {
  await takeAction(DB, "INC-1", ana, { action: "note", reason: "Edited", revision: 1, proposal: "p-1" });
  await rejectProposal(DB, "INC-1", ben, "p-2");
  expect(await decisions()).toMatchObject([{ llm_drafted: 1 }]);
  expect(await getTimeline(DB, "INC-1", ana)).toMatchObject([
    { event: "note", detail: { proposal: "p-1" } },
    { event: "proposal_rejected", actor: ben.name, detail: { proposal: "p-2" } },
  ]);
});

test("the timeline is in order and shows only your own questions, never anyone's key", async () => {
  await addToLog(DB, { subject: "INC-1", event: "detected", actor: "Detector", detail: {} });
  for (const person of [ana, ben]) {
    const detail = { text: `From ${person.name}`, asked_by: person.key };
    await addToLog(DB, { subject: "INC-1", event: "question", actor: person.name, detail });
    await addToLog(DB, { subject: "INC-1", event: "answer", actor: "Llama", detail });
  }
  const timeline = await getTimeline(DB, "INC-1", ana);
  expect(timeline.map(({ event, detail }) => [event, detail.text])).toEqual([
    ["detected", undefined],
    ["question", `From ${ana.name}`],
    ["answer", `From ${ana.name}`],
  ]);
  expect(JSON.stringify(timeline)).not.toContain(ana.key);
});

/** Sends a request to the API as Ana's browser. */
const api = (path: string, body?: object) =>
  SELF.fetch(`https://api.example/api/incidents/${path}`, {
    headers: { "x-visitor": "ana" },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });

test("the API makes changes, refuses with a reason, and shows and checks the history", async () => {
  const closed = await api("INC-1/actions", { action: "close", value: "benign", reason: "Fine", revision: 1 });
  expect(await closed.json()).toMatchObject({ status: "closed", revision: 2 });
  const late = await api("INC-1/actions", { action: "note", reason: "Late", revision: 1 });
  expect([late.status, ((await late.json()) as { error: string }).error]).toEqual([409, expect.stringContaining("changed")]);
  expect((await api("INC-1/actions", { action: "note", revision: 2 })).status).toBe(400);
  expect((await api("INC-none/actions", { action: "note", reason: "x", revision: 1 })).status).toBe(404);
  expect((await api("INC-1/reject", { proposal: "p-9" })).status).toBe(200);
  expect(await (await api("INC-1/timeline")).json()).toMatchObject([{ event: "close" }, { event: "proposal_rejected" }]);
  expect(await (await api("INC-1/integrity")).json()).toEqual({ intact: true, broken_at: null });
  await DB.prepare("UPDATE audit SET actor = 'Someone else' WHERE position = 2").run();
  expect(await (await api("INC-1/integrity")).json()).toEqual({ intact: false, broken_at: 2 });
});
