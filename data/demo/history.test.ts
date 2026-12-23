import { expect, test } from "vitest";
import { failedLogins } from "../../src/testing/events.ts";
import { testModel } from "../../src/testing/model.ts";
import { buildHistory, type Example, type Written } from "./history.ts";

const none: Written = { explanations: {}, chats: [] };
const example: Example = {
  scenario: "x",
  days: 3,
  analyst: 2,
  decisions: [
    { action: "note", reason: "Looks automated" },
    { action: "close", value: "true_positive", reason: "Many failed logins" },
  ],
};
const DAY = 86_400_000;

test("an example is a real detection, with decisions that follow the usual rules", async () => {
  const history = await buildHistory(testModel, [example], () => failedLogins(20), none);
  expect(history.incidents).toEqual([
    expect.objectContaining({
      client_ip: "198.18.0.1",
      attack_type: "login_abuse",
      severity: "high",
      score: 20,
      status: "closed",
      verdict: "true_positive",
      revision: 3,
      demo: 1,
      ago: 3 * DAY,
    }),
  ]);
  expect(JSON.parse(history.evidence[0].content)).toHaveLength(20);
  expect(history.decisions.map((d) => [d.action, d.analyst, d.new_value])).toEqual([
    ["note", "Example analyst 2", "a note is added"],
    ["close", "Example analyst 2", "closed as true positive"],
  ]);
  expect(history.audit.map(({ event }) => event)).toEqual(["detected", "note", "close"]);
  const times = history.audit.map(({ ago }) => ago);
  expect(times).toEqual([...times].sort((a, b) => b - a));
  expect(times.at(-1)).toBeGreaterThan(0);
});

test("the recording's name is not stored, because it is a label", async () => {
  const history = await buildHistory(testModel, [{ ...example, scenario: "secret_label" }], () => failedLogins(20), none);
  expect(JSON.stringify(history)).not.toContain("secret_label");
});

test("one recording can be used twice, for another client", async () => {
  const again = { ...example, client: "198.18.7.7" };
  const { incidents } = await buildHistory(testModel, [example, again], () => failedLogins(20), none);
  expect(incidents.map(({ client_ip }) => client_ip)).toEqual(["198.18.0.1", "198.18.7.7"]);
  expect(new Set(incidents.map(({ id }) => id)).size).toBe(2);
});

test("saved texts are added, and text about an unknown incident is refused", async () => {
  const [{ id }] = (await buildHistory(testModel, [example], () => failedLogins(20), none)).incidents;
  const written: Written = {
    explanations: { [id]: { explanation: "Why", suggested_type: "Brute force", cited: [`${id}-1`] } },
    chats: [{ incident: id, analyst: 1, messages: [{ question: "Q?", answer: "A." }] }],
  };
  const history = await buildHistory(testModel, [example], () => failedLogins(20), written);
  expect(history.incidents[0]).toMatchObject({ explanation: "Why", suggested_type: "Brute force", cited: `["${id}-1"]` });
  expect(history.chats[0]).toMatchObject({ title: "Q?", owner: "Example analyst 1", incident: id });
  expect(history.chats[0].messages.map(({ content }) => content)).toEqual(["Q?", "A."]);
  const lost = { ...written, chats: [{ ...written.chats[0], incident: "INC-none" }] };
  await expect(buildHistory(testModel, [example], () => failedLogins(20), lost)).rejects.toThrow("INC-none");
});

test("traffic that the detector does not flag is refused", async () => {
  await expect(buildHistory(testModel, [example], () => failedLogins(1), none)).rejects.toThrow("not flagged");
});
