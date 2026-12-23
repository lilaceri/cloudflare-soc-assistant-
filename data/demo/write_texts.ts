/**
 * Has Llama write the texts of the example history, once. Uses about 3,000 neurons. Needs a local backend that is its own demo:
 *
 *   npx wrangler dev --port 8787 --var ENVIRONMENT:demo --var RESET_PASSWORD:local
 *   node --experimental-strip-types data/demo/write_texts.ts
 *   npm run assets
 */
import { writeFileSync } from "node:fs";
import type { Explanation } from "../../src/shared.ts";
import { EXAMPLES } from "./examples.ts";
import type { Written } from "./history.ts";
import { build } from "./make_history.ts";

const QUESTIONS: [scenario: string, analyst: number, questions: string[]][] = [
  ["sql_injection", 1, ["What is this client trying to do?", "Did any of these requests succeed?"]],
  ["forgotten_password", 3, ["Is this a real attack?"]],
  ["authorised_scan", 1, ["Is this scan dangerous?"]],
  ["credential_stuffing", 2, ["Could this just be someone who forgot their password?"]],
  ["path_traversal", 2, ["Which files did they try to read?", "How serious is this?"]],
  ["ssrf", 3, ["Why was this flagged?"]],
];

/** Sends a request to the local backend. */
const post = async (path: string, body: object) => {
  const reply = await fetch(`http://localhost:8787/api${path}`, { method: "POST", body: JSON.stringify(body) });
  if (!reply.ok) throw new Error(`${path}: ${await reply.text()}`);
  return reply;
};

// Without decisions, so that no text mentions something that happened later
const plain = await build(
  EXAMPLES.map(({ decisions: _, ...example }) => example),
  { explanations: {}, chats: [] },
);
writeFileSync("assets/history.json", JSON.stringify(plain));
await new Promise((resolve) => setTimeout(resolve, 3_000)); // until the backend has the new file
await post("/reset", { password: "local" });

const written: Written = { explanations: {}, chats: [] };
const waiting = plain.incidents.map(({ id }) => id);
/** Explains incidents until none is left. */
const worker = async () => {
  for (let id = waiting.shift(); id; id = waiting.shift()) {
    const { written_by, ...text } = (await (await post(`/incidents/${id}/explanation`, {})).json()) as Explanation;
    if (written_by === "llm") written.explanations[id] = text;
    else console.warn(`${id}: Llama's reply was not usable`);
  }
};
await Promise.all([worker(), worker(), worker(), worker()]);
written.explanations = Object.fromEntries(Object.entries(written.explanations).sort());
written.chats = await Promise.all(
  QUESTIONS.map(async ([scenario, analyst, questions]) => {
    const incident = plain.incidents[EXAMPLES.findIndex((example) => example.scenario === scenario)].id;
    const messages = [];
    const chat = crypto.randomUUID();
    for (const question of questions) {
      const events = await (await post(`/chats/${chat}/messages`, { question, incident, time_zone: "Europe/London" })).text();
      const pieces = [...events.matchAll(/^data: (\{.*\})$/gm)].map(([, piece]) => JSON.parse(piece));
      messages.push({ question, answer: pieces.map(({ response = "" }) => response).join("") });
    }
    return { incident, analyst, messages };
  }),
);
writeFileSync("data/demo/written.json", `${JSON.stringify(written, null, 2)}\n`);
