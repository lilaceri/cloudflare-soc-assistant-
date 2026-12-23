/**
 * Writes assets/history.json, which a reset of the demo restores. Needs models/detector.json and data/full/.
 *
 *   node --experimental-strip-types data/demo/make_history.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { SentEvent } from "../../src/ingest.ts";
import { EXAMPLES } from "./examples.ts";
import { buildHistory, type Example, type Written } from "./history.ts";

/** Reads a JSON file. */
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

/** Reads a scenario's recorded traffic. */
const recording = (scenario: string): SentEvent[] =>
  gunzipSync(readFileSync(`data/full/scenarios/${scenario}.ndjson.gz`))
    .toString()
    .split("\n")
    .filter((line) => line)
    .map((line) => JSON.parse(line));

/** Builds the history from some examples and texts. */
export const build = (examples: Example[], written: Written) =>
  buildHistory(json("models/detector.json"), examples, recording, written);

if (process.argv[1].endsWith("make_history.ts")) {
  const history = await build(EXAMPLES, json("data/demo/written.json"));
  writeFileSync("assets/history.json", JSON.stringify(history));
  console.log(`${history.incidents.length} incidents, ${history.chats.length} chats`);
}
