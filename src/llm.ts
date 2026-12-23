/** Chooses the LLM: the real one, or recorded replies that cost nothing during development. */
import type { TextModel } from "./assistant.ts";
import type { Env } from "./index.ts";

/** Returns the LLM that the settings ask for. */
export function languageModel(env: Env): TextModel {
  return env.LLM === "recorded" ? { run: replay } : (env.AI as unknown as TextModel);
}

// Texts and tool calls as Llama 3.3 wrote them on 2026-12-23. The numbers in them do not match the current incidents.
const TODAY =
  "There are 102 incidents today. The most severe ones are 6 critical and 17 high incidents. The critical ones stand out.";
const WHY = "This incident may be an object ID enumeration attack. The traffic shows a pattern of trying different order IDs.";
const OTHER = "There is no recording for this question. Use npm run dev:llama to ask the real Llama.";
const EXPLANATION =
  "The client sent many GET requests to different order IDs in a short time, which is unusual because it exceeds the normal number of distinct paths.";

interface Input {
  messages: { role: string; content: string }[];
  stream?: boolean;
  response_format?: { json_schema: { properties: { evidence_ids: { items: { enum: string[] } } } } };
}

/** Replays the recording that fits best, in the format of Workers AI. */
async function replay(_model: string, input: object): Promise<unknown> {
  const { messages, response_format } = input as Input;
  if (response_format) {
    const evidence_ids = response_format.json_schema.properties.evidence_ids.items.enum;
    const response = { explanation: `(Recorded reply) ${EXPLANATION}`, attack_type: "object ID enumeration", evidence_ids };
    return { response, usage: { neurons: 0 } };
  }
  const question = messages.findLast(({ role }) => role === "user")?.content ?? "";
  const open = messages[0].content.match(/incident (INC-\w+) open/)?.[1];
  const why = open && /why|flagged|attack|this/i.test(question);
  const today = /today|happened|incidents/i.test(question);
  if ((why || today) && messages.at(-1)?.role !== "tool") {
    const call = why
      ? { name: "get_incident", arguments: JSON.stringify({ id: open }) }
      : { name: "list_incidents", arguments: JSON.stringify({ day: "today" }) };
    return events([{ tool_calls: [{ index: 0, id: "recorded", function: call }] }]);
  }
  const text = `(Recorded reply) ${why ? WHY : today ? TODAY : OTHER}`;
  return events(text.split(/(?<= )/).map((content) => ({ content })));
}

/** Returns a stream of server-sent events, one for each piece. */
function events(deltas: object[]): ReadableStream<Uint8Array> {
  const chunks = [...deltas.map((delta) => ({ choices: [{ delta }] })), { response: "", usage: { neurons: 0 } }];
  const lines = [...chunks.map((chunk) => JSON.stringify(chunk)), "[DONE]"];
  return new Blob([lines.map((line) => `data: ${line}\n\n`).join("")]).stream();
}
