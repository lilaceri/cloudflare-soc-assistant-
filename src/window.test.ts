import { env as bindings, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { expect, test } from "vitest";
import type { Env } from "./index.ts";
import { failedLogins, makeEvent } from "./testing/events.ts";
import { Window } from "./window.ts";

const env = bindings as unknown as Env;
let count = 0;

/** Returns an empty window with its own run name, and a way to read the incidents of that run. */
function setUp() {
  const run = `run-${++count}`;
  const stub = env.WINDOW.get(env.WINDOW.idFromName(run));
  const incidents = async () => (await env.DB.prepare("SELECT * FROM incidents WHERE run = ?").bind(run).all()).results;
  /** Returns the offsets of all stored events. */
  const stored = () =>
    runInDurableObject(stub, (_, state) =>
      [...state.storage.sql.exec<{ events: string }>("SELECT events FROM batches ORDER BY clock")].flatMap((row) =>
        JSON.parse(row.events).map((e: { offset_ms: number }) => e.offset_ms),
      ),
    );
  return { run, stub, incidents, stored };
}

test("an attack in the stream becomes an incident at the next scoring round", async () => {
  const { run, stub, incidents } = setUp();
  await stub.ingest({ run, clock: 5_000, events: failedLogins(4) });
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  expect(await incidents()).toMatchObject([{ client_ip: "198.18.0.1", status: "new", score: 5 }]);
  expect(await stub.status()).toEqual({ run, clock: 5_000, scored: 5_000, delayed: false });
});

test("a batch sent twice, or overlapping the last one, is stored once", async () => {
  const { run, stub, stored } = setUp();
  const batch = { run, clock: 2_000, events: [makeEvent(1_000), makeEvent(2_000)] };
  await stub.ingest(batch);
  await stub.ingest(batch);
  await stub.ingest({ run, clock: 4_000, events: [makeEvent(2_000), makeEvent(3_000)] });
  expect(await stored()).toEqual([1_000, 2_000, 3_000]);
});

test("a restart loses nothing", async () => {
  const { run, stub, incidents } = setUp();
  await stub.ingest({ run, clock: 200, events: failedLogins(2) });
  await runInDurableObject(stub, async (_, state) => {
    const restarted = new Window(state, env);
    await restarted.ingest({ run, clock: 5_000, events: failedLogins(2, 300) });
    await restarted.alarm();
  });
  expect(await incidents()).toHaveLength(1);
});

test("traffic too old for any later window is deleted", async () => {
  const { run, stub, stored } = setUp();
  await stub.ingest({ run, clock: 5_000, events: [makeEvent(4_000)] });
  await stub.ingest({ run, clock: 15_000, events: [makeEvent(14_000)] });
  await stub.ingest({ run, clock: 65_000, events: [makeEvent(64_000)] });
  await runDurableObjectAlarm(stub);
  expect(await stored()).toEqual([14_000, 64_000]);
});

test("if scoring fails it is reported as delayed, then catches up", async () => {
  const { run, stub, incidents } = setUp();
  await stub.ingest({ run, clock: 5_000, events: failedLogins(4) });
  await runInDurableObject(stub, async (instance) => {
    const window = instance as unknown as { env: Env };
    window.env = { ...env, DB: null as unknown as D1Database };
    await instance.alarm();
    window.env = env;
  });
  expect(await stub.status()).toMatchObject({ scored: 0, delayed: true });
  await stub.ingest({ run, clock: 70_000, events: [] });
  await runDurableObjectAlarm(stub);
  expect(await stub.status()).toMatchObject({ scored: 70_000, delayed: false });
  expect(await incidents()).toHaveLength(1);
});

test("when traffic stops, the last seconds are scored and the alarm ends", async () => {
  const { run, stub, incidents } = setUp();
  await stub.ingest({ run, clock: 6_000, events: failedLogins(4, 5_100) });
  await runDurableObjectAlarm(stub);
  expect(await incidents()).toHaveLength(0); // the round ending at 10 s is not complete yet
  await runDurableObjectAlarm(stub);
  expect(await incidents()).toHaveLength(1);
  expect(await runDurableObjectAlarm(stub)).toBe(false);
});

test("a new run clears the window", async () => {
  const { run, stub, stored } = setUp();
  await stub.ingest({ run, clock: 9_000, events: [makeEvent(8_000)] });
  await stub.ingest({ run: `${run}-b`, clock: 2_000, events: [makeEvent(1_000)] });
  expect(await stored()).toEqual([1_000]);
  expect(await stub.status()).toMatchObject({ run: `${run}-b`, clock: 2_000, scored: 0 });
});

test("an invalid batch is refused and nothing is stored", async () => {
  const { run, stub, stored } = setUp();
  await runInDurableObject(stub, async (instance) => {
    await expect(instance.ingest({ run, clock: 1_000, events: [makeEvent(), { bad: 1 }] })).rejects.toThrow("invalid batch");
  });
  expect(await stored()).toEqual([]);
});
