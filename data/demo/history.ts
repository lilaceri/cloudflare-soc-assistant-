/** Plans the example history of the demo: which recorded attacks were found, and what the example analysts decided. */

import { plan } from "../../src/actions.ts";
import type { ExampleMessage, History } from "../../src/demo.ts";
import { findAlerts, severityOf } from "../../src/detect.ts";
import { cleanBatch, type SentEvent } from "../../src/ingest.ts";
import type { Model } from "../../src/score.ts";
import type { ActionRequest, Explanation, Incident } from "../../src/shared.ts";

/** One example incident. */
export interface Example {
  /** The recording that it comes from. This name is not stored. */
  scenario: string;
  /** How many days before the reset it was found. */
  days: number;
  /** Another client address than the recorded one. */
  client?: string;
  /** The analyst's number, and what they did. */
  analyst?: number;
  decisions?: Pick<ActionRequest, "action" | "value" | "reason">[];
}

/** Texts that Llama wrote once, so that a reset uses none of its allowance. */
export interface Written {
  /** By incident ID. */
  explanations: Record<string, Pick<Explanation, "explanation" | "suggested_type" | "cited">>;
  chats: { incident: string; analyst: number; messages: { question: string; answer: string }[] }[];
}

const DAY = 86_400_000;
const MINUTE = 60_000;
const REQUESTS = 20; // kept as evidence, to keep the file small
const nameOf = (analyst: number) => `Example analyst ${analyst}`;

/** Returns an ID that stays the same from build to build. */
async function idOf(position: number): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`example ${position}`));
  return `INC-${[...new Uint8Array(hash.slice(0, 4))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** Runs the detector over the recordings and adds the decisions and texts. */
export async function buildHistory(
  model: Model & { evaluation?: unknown },
  examples: Example[],
  recording: (scenario: string) => SentEvent[],
  written: Written,
): Promise<History> {
  const history: History = {
    model: { version: model.version, threshold: model.threshold, evaluation: JSON.stringify(model.evaluation ?? {}) },
    incidents: [],
    evidence: [],
    decisions: [],
    chats: [],
    audit: [],
  };
  for (const [position, { scenario, days, client, analyst = 1, decisions = [] }] of examples.entries()) {
    const id = await idOf(position);
    const found = days * DAY;
    const events = cleanBatch(recording(scenario));
    const alerts = findAlerts(model, events, 0, Number.POSITIVE_INFINITY);
    if (!alerts.length) throw new Error(`example ${position} is not flagged by the detector`);
    const { group, score, reasons, client_ip, members } = alerts.reduce((a, b) => (b.score > a.score ? b : a));
    const severity: string = severityOf(group, score);
    const detail = { score, severity, model_version: model.version };
    history.audit.push({ subject: id, event: "detected", actor: "Detector", detail, ago: found });
    const requests = members.slice(0, REQUESTS).map((i) => {
      const { payload: _, ...request } = events[i];
      return { ...request, client_ip: client ?? client_ip };
    });
    history.evidence.push({ id: `${id}-1`, incident_id: id, content: JSON.stringify(requests), ago: found });

    let state = { status: "new", severity, verdict: null, assignee: null } as Pick<
      Incident,
      "status" | "severity" | "verdict" | "assignee"
    >;
    let ago = found - 25 * MINUTE; // after any chat
    for (const [n, decision] of decisions.entries()) {
      const { after, from, to } = plan(state, decision, nameOf(analyst));
      state = after;
      ago -= 5 * MINUTE;
      const { action, reason } = decision;
      const row = { id: `${id}-D${n + 1}`, incident_id: id, action, old_value: from, new_value: to, reason };
      history.decisions.push({ ...row, analyst: nameOf(analyst), ago });
      history.audit.push({ subject: id, event: action, actor: nameOf(analyst), detail: { from, to, reason }, ago });
    }
    const text = written.explanations[id];
    history.incidents.push({
      id,
      client_ip: client ?? client_ip,
      attack_type: group,
      ...state,
      score,
      threshold: model.threshold,
      model_version: model.version,
      reasons: JSON.stringify(reasons),
      explanation: text?.explanation ?? null,
      suggested_type: text?.suggested_type ?? null,
      cited: JSON.stringify(text?.cited ?? []),
      revision: 1 + decisions.length,
      demo: 1,
      run: "example",
      ago: found,
      updated_ago: decisions.length ? ago : found,
    });
  }
  for (const [position, { incident, analyst, messages }] of written.chats.entries()) {
    const start = history.incidents.find(({ id }) => id === incident)?.ago;
    if (start === undefined) throw new Error(`a chat is about the unknown incident ${incident}`);
    const chat = `example-${position + 1}`;
    const lines = messages.flatMap(({ question, answer }, i): ExampleMessage[] => {
      const ago = start - (5 + 2 * i) * MINUTE;
      return [
        { role: "user", content: question, author: nameOf(analyst), ago },
        { role: "assistant", content: answer, ago: ago - 5_000 },
      ];
    });
    history.chats.push({ id: chat, title: lines[0].content.slice(0, 80), owner: nameOf(analyst), incident, messages: lines });
    for (const { role, content, ago } of lines) {
      const [event, actor] = role === "user" ? ["question", nameOf(analyst)] : ["answer", "Llama"];
      const detail = { chat, text: content, tools: [], asked_by: "example" };
      history.audit.push({ subject: incident, event, actor, detail, ago });
    }
  }
  history.audit.sort((a, b) => b.ago - a.ago);
  return history;
}
