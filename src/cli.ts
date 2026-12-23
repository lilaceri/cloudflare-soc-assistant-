/**
 * Runs the shared code over files, for training and for checking an exported model.
 *
 *   zcat data/full/stream/train/*.gz | node --experimental-strip-types src/cli.ts features
 *   node --experimental-strip-types src/cli.ts score models/detector.json < rows.ndjson
 *
 * `features` reads events and prints the feature names, then one window per line. `score` prints one score per row.
 */
import { readFileSync, writeSync } from "node:fs";
import { createInterface } from "node:readline";
import { buildWindows, FEATURES, type TrafficEvent } from "./features.ts";
import { type Model, score } from "./score.ts";

const [command, modelPath] = process.argv.slice(2);
if (command !== "features" && !(command === "score" && modelPath)) throw new Error("use: cli.ts features | cli.ts score MODEL");

const input: unknown[] = [];
for await (const line of createInterface({ input: process.stdin })) if (line) input.push(JSON.parse(line));

/** Prints one JSON value per line, in batches to limit memory use. */
function print(rows: unknown[]): void {
  for (let i = 0; i < rows.length; i += 5_000) {
    const text = Buffer.from(
      rows
        .slice(i, i + 5_000)
        .map((row) => `${JSON.stringify(row)}\n`)
        .join(""),
    );
    for (let sent = 0; sent < text.length; ) sent += writeSync(1, text, sent);
  }
}

if (command === "features") {
  print([FEATURES]);
  print(buildWindows(input as TrafficEvent[]));
} else {
  const model = JSON.parse(readFileSync(modelPath, "utf8")) as Model;
  print((input as number[][]).map((row) => score(model, row)));
}
