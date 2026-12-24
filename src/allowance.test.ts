import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { addNeurons, FREE_NEURONS, neuronsLeft, noteIfUsedUp } from "./allowance.ts";
import type { Env } from "./index.ts";

const { DB } = env as unknown as Env;
const noon = Date.parse("2026-12-23T12:00:00Z");

beforeEach(async () => {
  await DB.prepare("DELETE FROM allowance").run();
});

test("neurons add up during a UTC day and start again the next day", async () => {
  expect(await neuronsLeft(DB, noon)).toBe(FREE_NEURONS);
  await addNeurons(DB, 100.5, noon);
  await addNeurons(DB, 50, noon + 1);
  expect(await neuronsLeft(DB, noon)).toBe(9_849.5);
  expect(await neuronsLeft(DB, noon + 12 * 3_600_000)).toBe(FREE_NEURONS);
});

test("the estimate never goes below zero", async () => {
  await addNeurons(DB, 12_000, noon);
  expect(await neuronsLeft(DB, noon)).toBe(0);
});

test("when Cloudflare says that the allowance is used up, nothing is left", async () => {
  const error = new Error("4006: you have used up your daily free allocation of 10,000 neurons");
  expect(await noteIfUsedUp(DB, new Error("1031"), noon)).toBe(false);
  expect(await neuronsLeft(DB, noon)).toBe(FREE_NEURONS);
  expect(await noteIfUsedUp(DB, error, noon)).toBe(true);
  expect(await neuronsLeft(DB, noon)).toBe(0);
});

test("when the LLM answers after a refusal, the refusal no longer counts", async () => {
  const error = new Error("4006: you have used up your daily free allocation of 10,000 neurons");
  await addNeurons(DB, 100, noon);
  await noteIfUsedUp(DB, error, noon);
  await noteIfUsedUp(DB, error, noon);
  await addNeurons(DB, 0, noon); // a failed answer used nothing, so it proves nothing
  expect(await neuronsLeft(DB, noon)).toBe(0);
  await addNeurons(DB, 50, noon);
  expect(await neuronsLeft(DB, noon)).toBe(9_850);
});
