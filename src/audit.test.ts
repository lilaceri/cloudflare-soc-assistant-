import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { addToLog, findTampering } from "./audit.ts";
import type { Env } from "./index.ts";

const { DB } = env as unknown as Env;
const log = async (event: string, subject = "INC-1") =>
  addToLog(DB, { subject, event, actor: "Analyst 4F2A", detail: { n: 1 } }, 5);
const rows = async (subject = "INC-1") =>
  (await DB.prepare("SELECT * FROM audit WHERE subject = ? ORDER BY position").bind(subject).all()).results;

beforeEach(async () => {
  await DB.prepare("DELETE FROM audit").run();
});

test("each entry links to the one before it, separately for every subject", async () => {
  await log("detected");
  await log("closed");
  await log("detected", "INC-2");
  const [first, second] = await rows();
  expect(first).toMatchObject({ position: 1, event: "detected", actor: "Analyst 4F2A", detail: '{"n":1}', previous_hash: "" });
  expect(second).toMatchObject({ position: 2, previous_hash: first.hash, created_at: 5 });
  expect(await rows("INC-2")).toMatchObject([{ position: 1, previous_hash: "" }]);
});

test("entries added at the same moment are all kept, in one chain", async () => {
  await Promise.all(["a", "b", "c", "d"].map((event) => log(event)));
  expect((await rows()).map((row) => row.position)).toEqual([1, 2, 3, 4]);
  expect(await findTampering(DB, "INC-1")).toBeNull();
});

test.each([
  ["changed text", "UPDATE audit SET detail = '{}' WHERE position = 2", 2],
  ["a changed person", "UPDATE audit SET actor = 'Analyst 0000' WHERE position = 1", 1],
  ["a changed time", "UPDATE audit SET created_at = 9 WHERE position = 3", 3],
  ["a removed entry", "DELETE FROM audit WHERE position = 2", 3],
  ["a removed start", "DELETE FROM audit WHERE position = 1", 2],
  ["a history moved to another incident", "UPDATE audit SET subject = 'INC-1' WHERE subject = 'INC-9'", 1],
])("the check finds %s", async (_, change, position) => {
  if (change.includes("INC-9")) await log("detected", "INC-9");
  else for (const event of ["detected", "note", "closed"]) await log(event);
  expect(await findTampering(DB, "INC-1")).toBeNull();
  await DB.prepare(change).run();
  expect(await findTampering(DB, "INC-1")).toBe(position);
});
