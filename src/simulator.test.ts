import { env as bindings, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Env } from "./index.ts";
import type { Batch } from "./window.ts";

const env = bindings as unknown as Env;
let count = 0;

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: Date.now() }));
afterEach(() => void vi.useRealTimers());

/** Returns a new simulator whose batches are collected instead of being sent to the window. */
async function setUp() {
  const stub = env.SIMULATOR.get(env.SIMULATOR.idFromName(`simulator-${++count}`));
  const batches: Batch[] = [];
  const receiver = { ingest: async (batch: Batch) => void batches.push(batch) };
  await runInDurableObject(stub, (instance) => {
    const WINDOW = { idFromName: () => "id", get: () => receiver };
    (instance as unknown as { env: Env }).env = { ...env, WINDOW: WINDOW as unknown as Env["WINDOW"] };
  });
  /** Lets some seconds pass and runs the alarm, as Cloudflare would. */
  const pass = async (seconds: number) => {
    vi.setSystemTime(Date.now() + seconds * 1_000);
    return runDurableObjectAlarm(stub);
  };
  const offsets = () => batches.flatMap((b) => b.events.map((e) => (e as { offset_ms: number }).offset_ms));
  return { stub, batches, pass, offsets, receiver };
}

test("traffic arrives when it is due, without gaps or repeats", async () => {
  const { stub, batches, pass, offsets } = await setUp();
  const { run } = await stub.start(1);
  await pass(2);
  await pass(2);
  expect(batches.map((b) => [b.run, b.clock])).toEqual([
    [run, 2_000],
    [run, 4_000],
  ]);
  expect(offsets()).toEqual([0, 1_000, 2_000, 3_000, 4_000]);
});

test("speed makes the clock run faster, and can change during a run", async () => {
  const { stub, batches, pass } = await setUp();
  await stub.start(5);
  await pass(2);
  await stub.setSpeed(2);
  await pass(2);
  expect(batches.map((b) => b.clock)).toEqual([10_000, 14_000]);
});

test.each([0, -1, 11, Number.NaN])("a speed of %d is refused", async (speed) => {
  const { stub } = await setUp();
  await runInDurableObject(stub, async (simulator) => {
    await expect(simulator.start(speed)).rejects.toThrow("speed");
  });
});

test("an injected scenario starts now and is mixed in by time", async () => {
  const { stub, batches, pass, offsets } = await setUp();
  await stub.start(1);
  await pass(2);
  expect((await stub.inject("brute_force")).injected).toEqual(["brute_force"]);
  await pass(2);
  expect(batches[1].events).toHaveLength(22); // 20 failed logins and 2 ordinary requests
  expect(offsets()).toEqual([...offsets()].sort((a, b) => a - b));
  await pass(2);
  expect(batches[2].events).toHaveLength(2);
});

test("only known scenarios can be injected, and only while running", async () => {
  const { stub } = await setUp();
  await runInDurableObject(stub, async (simulator) => {
    await expect(simulator.inject("brute_force")).rejects.toThrow("not running");
    await simulator.start(1);
    await expect(simulator.inject("../detector")).rejects.toThrow("unknown scenario");
  });
});

test("it can be stopped", async () => {
  const { stub, pass } = await setUp();
  await stub.start(1);
  expect(await stub.stop()).toMatchObject({ running: false });
  expect(await pass(2)).toBe(false);
});

test("it reads on into the next chunk, and stops itself at the end of the recording", async () => {
  const { stub, pass, offsets } = await setUp();
  await stub.start(10);
  for (let i = 0; i < 60; i++) await pass(10);
  expect(offsets()).toHaveLength(600);
  expect(await stub.status()).toMatchObject({ running: false });
  expect(await pass(2)).toBe(false);
});

test("traffic that could not be delivered is sent again", async () => {
  const { stub, pass, offsets, receiver } = await setUp();
  await stub.start(1);
  const deliver = receiver.ingest;
  receiver.ingest = async () => Promise.reject(new Error("window unavailable"));
  await pass(2);
  receiver.ingest = deliver;
  await pass(2);
  expect(offsets()).toEqual([0, 1_000, 2_000, 3_000, 4_000]);
});

test("a long pause does not cause a flood of traffic", async () => {
  const { stub, batches, pass } = await setUp();
  await stub.start(1);
  await pass(3_600);
  expect(batches[0].clock).toBe(10_000);
});

test("a new run starts from the beginning under a new name", async () => {
  const { stub, batches, pass } = await setUp();
  const first = await stub.start(1);
  await pass(4);
  const second = await stub.start(1);
  await pass(2);
  expect(second.run).not.toBe(first.run);
  expect(batches[1].clock).toBe(2_000);
});
