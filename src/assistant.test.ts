import { env } from "cloudflare:test";
import { beforeAll, expect, test } from "vitest";
import { answer, type Piece, type Turn } from "./assistant.ts";
import type { Env } from "./index.ts";
import { fakeAi } from "./testing/ai.ts";
import testData from "./testing/test-data.sql?raw";

const { DB } = env as unknown as Env;
const context = { now: new Date("2026-12-23T18:00:00Z"), timeZone: "Europe/London" };
const today = { name: "list_incidents", args: { day: "today" } };

beforeAll(async () => {
  const statements = testData.split(";\n").filter((sql) => sql.trim());
  await DB.batch(statements.map((sql) => DB.prepare(sql)));
});

/** Asks a question and returns all pieces of the reply. */
async function ask(ai: ReturnType<typeof fakeAi>["ai"], turns: Turn[] = [{ role: "user", content: "Hello" }], open?: string) {
  const pieces: Piece[] = [];
  for await (const piece of answer(ai, DB, turns, context, open)) pieces.push(piece);
  return pieces;
}
const textOf = (pieces: Piece[]) => pieces.map((p) => ("response" in p ? p.response : "")).join("");

test("text is passed on piece by piece, then the neurons used", async () => {
  const { ai } = fakeAi(["Hel", "lo"]);
  expect(await ask(ai)).toEqual([{ response: "Hel" }, { response: "lo" }, { neurons: 7 }]);
});

test("a tool's result goes back to the LLM, and its list goes to the page", async () => {
  const { ai, inputs } = fakeAi([today], ["Start with test-3."]);
  const pieces = await ask(ai);
  expect(pieces[0]).toEqual({ tool: "list_incidents", input: '{"day":"today"}' });
  expect(pieces[1]).toMatchObject({ incidents: { total: 6 } });
  expect(textOf(pieces)).toBe("Start with test-3.");
  expect(pieces.at(-1)).toEqual({ neurons: 14 });
  const [call, result] = inputs[1].messages.slice(-2);
  expect(call).toMatchObject({ role: "assistant", tool_calls: [{ id: "call-0", function: { name: "list_incidents" } }] });
  expect(result).toMatchObject({ role: "tool", tool_call_id: "call-0" });
  expect(result.content).toContain('"total":6');
});

test("when the LLM repeats a call, it must answer without tools", async () => {
  const { ai, inputs } = fakeAi([today], [today], ["Done."]);
  const pieces = await ask(ai);
  expect(textOf(pieces)).toBe("Done.");
  expect(pieces.filter((p) => "incidents" in p)).toHaveLength(1);
  expect(inputs.map((input) => Boolean(input.tools))).toEqual([true, true, false]);
});

test("there are at most three rounds of tool calls", async () => {
  const call = (id: string) => [{ name: "get_incident", args: { id } }];
  const { ai, inputs } = fakeAi(call("test-1"), call("test-2"), call("test-3"), ["Done."]);
  expect(textOf(await ask(ai))).toBe("Done.");
  expect(inputs.map((input) => Boolean(input.tools))).toEqual([true, true, true, false]);
});

test("the LLM is told the analyst's date and which incident is open", async () => {
  const { ai, inputs } = fakeAi(["Hi"]);
  await ask(ai, undefined, "INC-7");
  expect(inputs[0].messages[0].role).toBe("system");
  expect(inputs[0].messages[0].content).toContain("2026-12-23");
  expect(inputs[0].messages[0].content).toContain("INC-7");
  for (const text of ["start, by its ID", "assess", "recommend"]) expect(inputs[0].messages[0].content).toContain(text);
});

test("only the latest part of a long chat is sent", async () => {
  const turns = Array.from({ length: 41 }, (_, i): Turn => ({ role: i % 2 ? "assistant" : "user", content: `message ${i}` }));
  const { ai, inputs } = fakeAi(["Hi"]);
  await ask(ai, turns);
  const sent = inputs[0].messages.slice(1);
  expect(sent.length).toBeLessThanOrEqual(11);
  expect([sent[0].role, sent.at(-1).content]).toEqual(["user", "message 40"]);
});

test("arguments that are not valid JSON do not stop the answer", async () => {
  const { ai } = fakeAi([{ name: "get_metrics", args: "{broken" as unknown as object }], ["Fine."]);
  expect(textOf(await ask(ai))).toBe("Fine.");
});

test("a long chat is also shortened by its length, but the question is always sent", async () => {
  const turns = Array.from(
    { length: 7 },
    (_, i): Turn => ({ role: i % 2 ? "assistant" : "user", content: `${i}`.repeat(1_900) }),
  );
  const { ai, inputs } = fakeAi(["Hi"]);
  await ask(ai, turns);
  const sent = inputs[0].messages.slice(1).map((m: { content: string }) => m.content);
  expect(sent.join("").length).toBeLessThanOrEqual(8_000);
  expect(sent.at(-1)).toBe(turns[6].content);
});

test.each([
  ["Please check the card. Nothing changes until you confirm it.", "escalate", 1],
  ["That is not possible: a verdict is needed: true_positive, false_positive, benign, inconclusive.", "close", 0],
])("a request for a change ends with a fixed text, without asking the LLM again: %s", async (text, action, cards) => {
  const { ai, inputs } = fakeAi([{ name: "propose_action", args: { id: "test-1", action, reason: "x" } }], ["Done!"]);
  const pieces = await ask(ai);
  expect(pieces.filter((piece) => "proposal" in piece)).toHaveLength(cards);
  expect(textOf(pieces)).toBe(text);
  expect(inputs).toHaveLength(1);
});

test("a tool call that Llama writes as text is run, not shown", async () => {
  const { ai } = fakeAi(["Let me look. ", '{"name": "get_inc', 'ident", "parameters": {"id": "INC-9"}}'], ["There is none."]);
  const pieces = await ask(ai);
  expect(textOf(pieces)).toBe("Let me look. There is none.");
  expect(pieces).toContainEqual({ tool: "get_incident", input: '{"id":"INC-9"}' });
});

test("other text in braces is shown", async () => {
  const { ai } = fakeAi(["The body was ", '{"qty":', "-1} each time."]);
  expect(textOf(await ask(ai))).toBe('The body was {"qty":-1} each time.');
});
