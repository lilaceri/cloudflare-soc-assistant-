/** Stands in for the deployed assets in tests: a small model and a short recording. Runs in Node. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { buildHistory } from "../../data/demo/history.ts";
import type { History } from "../demo.ts";
import { failedLogins, makeEvent } from "./events.ts";
import { testModel } from "./model.ts";

const lines = (rows: unknown[]) => gzipSync(rows.map((row) => `${JSON.stringify(row)}\n`).join(""));

/** Returns an example history of one closed incident and one chat. */
async function testHistory(): Promise<History> {
  const decisions = [{ action: "close" as const, value: "true_positive", reason: "Clear" }];
  const examples = [{ scenario: "brute_force", days: 3, analyst: 1, decisions }];
  const build = (written: Parameters<typeof buildHistory>[3]) =>
    buildHistory(testModel, examples, () => failedLogins(20), written);
  const [{ id }] = (await build({ explanations: {}, chats: [] })).incidents;
  return build({ explanations: {}, chats: [{ incident: id, analyst: 1, messages: [{ question: "Why?", answer: "Because." }] }] });
}

/** Writes the test files to a temporary folder and returns its path. */
export async function writeTestAssets(): Promise<string> {
  const history = await testHistory();
  const files = {
    "detector.json": JSON.stringify(testModel),
    // One ordinary request a second for ten minutes, in two chunks
    "stream/events-000.ndjson.gz": lines(
      Array.from({ length: 300 }, (_, i) => makeEvent(i * 1_000, { client_ip: "198.18.0.9" })),
    ),
    "stream/events-001.ndjson.gz": lines(
      Array.from({ length: 300 }, (_, i) => makeEvent(300_000 + i * 1_000, { client_ip: "198.18.0.9" })),
    ),
    "history.json": JSON.stringify(history),
    "scenarios/brute_force.ndjson.gz": lines(failedLogins(20)),
  };
  const folder = mkdtempSync(join(tmpdir(), "soc-assets-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }
  return folder;
}
