/** Stands in for the deployed assets in tests: a small model and a short recording. Runs in Node. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { failedLogins, makeEvent } from "./events.ts";
import { testModel } from "./model.ts";

const lines = (rows: unknown[]) => gzipSync(rows.map((row) => `${JSON.stringify(row)}\n`).join(""));

/** Writes the test files to a temporary folder and returns its path. */
export function writeTestAssets(): string {
  const files = {
    "detector.json": JSON.stringify(testModel),
    // One ordinary request a second for ten minutes, in two chunks
    "stream/events-000.ndjson.gz": lines(
      Array.from({ length: 300 }, (_, i) => makeEvent(i * 1_000, { client_ip: "198.18.0.9" })),
    ),
    "stream/events-001.ndjson.gz": lines(
      Array.from({ length: 300 }, (_, i) => makeEvent(300_000 + i * 1_000, { client_ip: "198.18.0.9" })),
    ),
    "scenarios/brute_force.ndjson.gz": lines(failedLogins(20)),
  };
  const folder = mkdtempSync(join(tmpdir(), "soc-assets-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }
  return folder;
}
