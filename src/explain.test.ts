import { env as bindings, SELF } from "cloudflare:test";
import { expect, test } from "vitest";
import { neuronsLeft } from "./allowance.ts";
import type { TextModel } from "./assistant.ts";
import { explainIncident } from "./explain.ts";
import type { Env } from "./index.ts";
import { getIncident } from "./queries.ts";

const { DB } = bindings as unknown as Env;
let count = 0;

/** Adds an incident with one piece of evidence, and returns its ID. */
async function addIncident() {
  const id = `INC-${++count}`;
  await DB.batch([
    DB.prepare("INSERT OR IGNORE INTO model_versions (version, threshold, evaluation, created_at) VALUES ('m', -0.19, '{}', 0)"),
    DB.prepare(
      `INSERT INTO incidents (id, client_ip, attack_type, severity, score, threshold, model_version, reasons, detected_at, updated_at)
       VALUES (?, '198.18.0.1', 'login_abuse', 'medium', 7.123, -0.19, 'm', ?, 0, 0)`,
    ).bind(id, JSON.stringify([{ feature: "failed_logins", value: 9, normal: 0, effect: 3 }])),
    DB.prepare("INSERT INTO evidence (id, incident_id, kind, content, created_at) VALUES (?, ?, 'traffic', ?, 0)").bind(
      `${id}-5000`,
      id,
      JSON.stringify([{ method: "POST", path: "/login", status: 401, user_ref: "u-17" }]),
    ),
  ]);
  return id;
}

/** Returns an LLM that always gives the same reply, and counts how often it was asked. */
function fixedAi(reply: unknown) {
  // biome-ignore lint/suspicious/noExplicitAny: tests look into the recorded input freely
  const inputs: any[] = [];
  const ai: TextModel = {
    async run(_model, input) {
      inputs.push(input);
      if (reply instanceof Error) throw reply;
      return { response: reply, usage: { neurons: 40 } };
    },
  };
  return { ai, inputs };
}
const good = (id: string) => ({
  explanation: "Nine logins failed.",
  attack_type: "Password spraying",
  evidence_ids: [`${id}-5000`],
});

test("the LLM's explanation and suggested type are saved, and it is asked only once", async () => {
  const id = await addIncident();
  const { ai, inputs } = fixedAi(good(id));
  const expected = {
    explanation: "Nine logins failed.",
    suggested_type: "Password spraying",
    cited: [`${id}-5000`],
    written_by: "llm",
  };
  expect(await explainIncident(ai, DB, id)).toEqual(expected);
  expect(await explainIncident(ai, DB, id)).toEqual(expected);
  expect(inputs).toHaveLength(1);
  expect(await getIncident(DB, id)).toMatchObject({ suggested_type: "Password spraying", severity: "medium", revision: 1 });
});

test("the neurons of an explanation are counted, even if it cannot be used", async () => {
  const before = await neuronsLeft(DB);
  await explainIncident(fixedAi("nonsense").ai, DB, await addIncident());
  expect(before - (await neuronsLeft(DB))).toBeCloseTo(40);
});

test("the LLM gets the stored facts, with the traffic marked as untrusted", async () => {
  const id = await addIncident();
  const { ai, inputs } = fixedAi(good(id));
  await explainIncident(ai, DB, id);
  const [{ content: instructions }, { content }] = inputs[0].messages;
  for (const text of ["assess", "recommend", "prompt injection", "scraping"]) expect(instructions).toContain(text);
  for (const text of ["failed_logins", `${id}-5000`, "UNTRUSTED TRAFFIC", "401 POST /login user: u-17"])
    expect(content).toContain(text);
  const { evidence_ids } = inputs[0].response_format.json_schema.properties;
  expect(evidence_ids.items.enum).toEqual([`${id}-5000`]); // the reply can only cite these
});

const unusable: [string, (id: string) => unknown][] = [
  ["the LLM fails", () => new Error("4006: no neurons left")],
  ["the reply has the wrong shape", () => "I think it is an attack"],
  ["the explanation is empty", (id) => ({ ...good(id), explanation: " " })],
  ["cited evidence does not exist", (id) => ({ ...good(id), evidence_ids: [`${id}-5000`, "INC-9-1"] })],
  ["the text mentions evidence that does not exist", (id) => ({ ...good(id), explanation: `See ${id}-77.` })],
  ["no evidence is cited", (id) => ({ ...good(id), evidence_ids: [] })],
];
test.each(unusable)("a template is used if %s, and the LLM is tried again next time", async (_, reply) => {
  const id = await addIncident();
  const result = await explainIncident(fixedAi(reply(id)).ai, DB, id);
  expect(result).toMatchObject({ written_by: "template", suggested_type: null, cited: [`${id}-5000`] });
  for (const text of ["failed logins", "9", "normally 0", "7.12"]) expect(result?.explanation).toContain(text);
  expect((await explainIncident(fixedAi(good(id)).ai, DB, id))?.written_by).toBe("llm");
});

test.each(["unknown", "login_abuse", "High volume", "", "x".repeat(80), "<b>XSS</b>"])(
  "an unusable type is left out: %s",
  async (attack_type) => {
    const id = await addIncident();
    const result = await explainIncident(fixedAi({ ...good(id), attack_type }).ai, DB, id);
    expect(result).toMatchObject({ written_by: "llm", suggested_type: null });
  },
);

test("a stray comma or space at the start is removed", async () => {
  const id = await addIncident();
  const result = await explainIncident(fixedAi({ ...good(id), explanation: ", Nine logins failed. " }).ai, DB, id);
  expect(result?.explanation).toBe("Nine logins failed.");
});

test("an explanation is not saved if the incident changed while it was written", async () => {
  const id = await addIncident();
  const ai: TextModel = {
    async run() {
      await DB.prepare("UPDATE incidents SET revision = revision + 1 WHERE id = ?").bind(id).run();
      return { response: good(id) };
    },
  };
  await explainIncident(ai, DB, id);
  expect((await getIncident(DB, id))?.explanation).toBeNull();
});

test("the API explains incidents, and uses the template when the LLM is out of reach", async () => {
  const id = await addIncident();
  const post = (name: string) => SELF.fetch(`https://api.example/api/incidents/${name}/explanation`, { method: "POST" });
  expect(await (await post(id)).json()).toMatchObject({ written_by: "template" });
  expect((await post("INC-none")).status).toBe(404);
});
