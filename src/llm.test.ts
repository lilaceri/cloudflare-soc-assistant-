import { env as bindings } from "cloudflare:test";
import { expect, test } from "vitest";
import { answer, type Piece } from "./assistant.ts";
import { explainIncident } from "./explain.ts";
import type { Env } from "./index.ts";
import { languageModel } from "./llm.ts";
import { addIncident } from "./testing/incidents.ts";

const env = bindings as unknown as Env;
const recorded = languageModel({ ...env, LLM: "recorded" });

/** Asks the recorded LLM and returns the answer's pieces. */
async function ask(content: string, openIncident?: string): Promise<Piece[]> {
  const pieces: Piece[] = [];
  const context = { now: new Date(), timeZone: "UTC" };
  for await (const piece of answer(recorded, env.DB, [{ role: "user", content }], context, openIncident)) pieces.push(piece);
  return pieces;
}
const textOf = (pieces: Piece[]) => pieces.map((piece) => ("response" in piece ? piece.response : "")).join("");

test("the real LLM is used unless recorded replies are asked for", () => {
  expect(languageModel({ ...env, LLM: "llama" })).toBe(env.AI);
});

test("recorded replies use the real tools, are marked as recorded and cost nothing", async () => {
  const today = await ask("What incidents have happened today?");
  expect(today).toContainEqual(expect.objectContaining({ incidents: expect.anything() }));
  expect(textOf(today)).toMatch(/^\(Recorded reply\) /);
  expect(today.at(-1)).toEqual({ neurons: 0 });
  await addIncident(env.DB, "INC-1");
  expect(await ask("Why was this flagged?", "INC-1")).toContainEqual({ tool: "get_incident", input: '{"id":"INC-1"}' });
  expect(textOf(await ask("Hello"))).toMatch(/^\(Recorded reply\) /);
});

test("a recorded explanation cites the incident's own evidence", async () => {
  await addIncident(env.DB, "INC-2");
  const result = await explainIncident(recorded, env.DB, "INC-2");
  expect(result).toMatchObject({ written_by: "llm", cited: ["INC-2-1"] });
  expect(result?.explanation).toMatch(/^\(Recorded reply\) /);
});
