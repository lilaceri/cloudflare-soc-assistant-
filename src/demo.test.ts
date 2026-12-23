import { createExecutionContext, env, SELF } from "cloudflare:test";
import { expect, test, vi } from "vitest";
import { findTampering } from "./audit.ts";
import { isOwner } from "./demo.ts";
import { listChats, saveMessage } from "./history.ts";
import { visitor } from "./identity.ts";
import backend, { type Env } from "./index.ts";
import { addIncident } from "./testing/incidents.ts";

const bindings = env as unknown as Env;
const { DB, CHAT } = bindings;
const create = vi.fn(async () => ({}));
const live = { ...bindings, RESET_PASSWORD: "correct horse", NEO4J_URI: "x", GRAPH_SYNC: { create } } as unknown as Env;

/** Asks for a reset. */
const reset = (password: unknown, settings: Partial<Env> = {}) =>
  backend.fetch(
    new Request("https://api.example/api/reset", { method: "POST", body: JSON.stringify({ password }) }),
    { ...live, ...settings },
    createExecutionContext(),
  );
/** Counts a table's rows. */
const count = (table: string) => DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>("n");

test("only the stored password is the owner's", async () => {
  expect(await isOwner("a", "a")).toBe(true);
  for (const [given, stored] of [
    ["b", "a"],
    ["", ""],
    ["", undefined],
    [undefined, undefined],
    [1, "1"],
  ] as const) {
    expect(await isOwner(given, stored)).toBe(false);
  }
});

test("a reset is refused without the password, and outside the demo", async () => {
  await addIncident(DB, "INC-OLD");
  expect((await reset("wrong")).status).toBe(403);
  expect((await reset("correct horse", { RESET_PASSWORD: undefined })).status).toBe(403);
  expect((await reset("correct horse", { ENVIRONMENT: "local" })).status).toBe(403);
  expect(await count("incidents")).toBe(1);
  expect(create).not.toHaveBeenCalled();
});

test("a reset replaces everything with the example history", async () => {
  await addIncident(DB, "INC-OLDER");
  const old = CHAT.get(CHAT.idFromName("old"));
  await saveMessage(DB, "old", await visitor("a"), "user", "Old question", ["INC-OLDER"]);
  await old.restore([{ role: "user", content: "Old question", ago: 0 }], 1);
  await SELF.fetch("https://api.example/api/stream/start", { method: "POST", body: '{"speed":1}' });
  for (const round of [1, 2]) {
    expect((await reset("correct horse")).status).toBe(200);
    expect(create).toHaveBeenCalledTimes(round);
    expect(await DB.prepare("SELECT count(*) AS n, min(demo) AS demo FROM incidents").first()).toEqual({ n: 1, demo: 1 });
    expect(await count("decisions")).toBe(1);
    expect(await count("evidence")).toBe(1);
  }
  expect(create).toHaveBeenLastCalledWith({ params: { rebuild: true } });
  const incident = await DB.prepare("SELECT id, status, detected_at, updated_at FROM incidents").first<Record<string, number>>();
  const { id, detected_at, updated_at, status } = incident as unknown as {
    id: string;
    detected_at: number;
    updated_at: number;
    status: string;
  };
  expect(status).toBe("closed");
  expect(Date.now() - detected_at).toBeGreaterThan(2 * 86_400_000);
  expect(updated_at).toBeGreaterThan(detected_at);
  expect(await count("audit")).toBe(4); // found, closed, question, answer
  expect(await findTampering(DB, id)).toBeNull();
  const [chat, ...others] = await listChats(DB, null);
  expect(others).toEqual([]);
  expect(chat).toMatchObject({ title: "Why?", owner: "Example analyst 1", mine: false });
  const { messages } = await CHAT.get(CHAT.idFromName(chat.id)).history();
  expect(messages.map(({ role, content }) => [role, content])).toEqual([
    ["user", "Why?"],
    ["assistant", "Because."],
  ]);
  expect((await old.history()).messages).toEqual([]);
  const stream = (await (await SELF.fetch("https://api.example/api/stream")).json()) as {
    simulator: { running: boolean };
    window: object;
  };
  expect(stream.simulator.running).toBe(false);
  expect(stream.window).toMatchObject({ clock: 0 });
});
