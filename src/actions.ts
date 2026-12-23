/** Changes that people make to incidents. Nothing else, and never the LLM, may call takeAction. */
import { addToLog, auditEntry, lastEntry } from "./audit.ts";
import { SEVERITIES } from "./detect.ts";
import type { Person } from "./identity.ts";
import { type Database, getIncident } from "./queries.ts";
import { ACTIONS, type ActionRequest, type Incident, type Proposal, type TimelineEntry, VERDICTS } from "./shared.ts";

/** A change that was refused, with the HTTP status that says why. */
export class Refusal extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const REASON_LENGTH = 1_000;
const TRIES = 5;

type Draft = Pick<ActionRequest, "action" | "value" | "reason">;

/** What a change does: the incident's new state, and the change in words. */
interface Plan {
  after: Pick<Incident, "status" | "severity" | "verdict" | "assignee">;
  from: string;
  to: string;
}

/** Works out what a change would do. Throws a Refusal if it is not allowed. */
export function plan(incident: Pick<Incident, keyof Plan["after"]>, { action, value, reason }: Draft, analyst: string): Plan {
  const { status, severity, verdict, assignee } = incident;
  if (!ACTIONS.includes(action)) throw new Refusal(400, `unknown action; choose one of ${ACTIONS.join(", ")}`);
  if (typeof reason !== "string" || !reason.trim() || reason.length > REASON_LENGTH) {
    throw new Refusal(400, `a reason of 1 to ${REASON_LENGTH} characters is needed`);
  }
  const closed = status === "closed";
  if (closed && action !== "reopen" && action !== "note") throw new Refusal(400, "the incident is closed; reopen it first");
  // Any action shows that someone is working on a new incident
  const after = { status: status === "new" ? "in_progress" : status, severity, verdict, assignee };
  /** Returns the plan, unless nothing would change. */
  const change = (from: string | null, to: string): Plan => {
    if (from === to) throw new Refusal(400, `it is already ${to.replaceAll("_", " ")}`);
    return { after, from: (from ?? "none").replaceAll("_", " "), to: to.replaceAll("_", " ") };
  };
  switch (action) {
    case "assign":
      after.status = "in_progress";
      after.assignee = analyst;
      return change(assignee, analyst);
    case "verdict":
      after.verdict = knownVerdict(value);
      return change(verdict, after.verdict);
    case "severity":
      if (!(SEVERITIES as unknown[]).includes(value)) throw new Refusal(400, `severity must be ${SEVERITIES.join(", ")}`);
      after.severity = value as string;
      return change(severity, after.severity);
    case "note":
      return { after, from: "", to: "a note is added" };
    case "escalate":
      after.status = "escalated";
      return change(status, "escalated");
    case "close":
      after.status = "closed";
      after.verdict = value ? knownVerdict(value) : knownVerdict(verdict);
      return change(status, `closed as ${after.verdict}`);
    case "reopen":
      if (!closed) throw new Refusal(400, "the incident is not closed");
      after.status = "in_progress";
      return change(status, "in_progress");
  }
}

/** Returns a verdict if it is one of the four. */
function knownVerdict(value: unknown): string {
  if ((VERDICTS as readonly unknown[]).includes(value)) return value as string;
  throw new Refusal(400, `a verdict is needed: ${VERDICTS.join(", ")}`);
}

/** Returns the incident, or refuses if there is none. */
async function find(db: Database, id: string): Promise<Incident> {
  const incident = await getIncident(db, id);
  if (!incident) throw new Refusal(404, `there is no incident ${id}`);
  return incident;
}

/** Makes one change to an incident, and records the decision and an audit entry with it. Returns the changed incident. */
export async function takeAction(db: D1Database, id: string, person: Person, request: ActionRequest): Promise<Incident> {
  for (let attempt = 1; ; attempt++) {
    // Read before the incident: if anyone changes it after this, the audit entry's position is taken and nothing is saved
    const last = await lastEntry(db, id);
    const incident = await find(db, id);
    const { after, from, to } = plan(incident, request, person.name);
    if (incident.revision !== request.revision) {
      throw new Refusal(409, "the incident has changed since you opened it; check it and try again");
    }
    const now = Date.now();
    const { action, reason, proposal } = request;
    const detail = { from, to, reason, ...(proposal && { proposal, drafted_by: "Llama" }) };
    try {
      await db.batch([
        await auditEntry(db, { subject: id, event: action, actor: person.name, detail }, last, now),
        db
          .prepare(
            `UPDATE incidents SET status = ?, severity = ?, verdict = ?, assignee = ?, revision = revision + 1, updated_at = ?
             WHERE id = ?`,
          )
          .bind(after.status, after.severity, after.verdict, after.assignee, now, id),
        db
          .prepare(
            `INSERT INTO decisions (id, incident_id, action, old_value, new_value, reason, analyst, llm_drafted, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(crypto.randomUUID(), id, action, from, to, reason, person.name, proposal ? 1 : 0, now),
      ]);
      return await find(db, id);
    } catch (error) {
      // Someone else added to the history at the same moment: look again
      if (attempt === TRIES || !String(error).includes("UNIQUE")) throw error;
    }
  }
}

/** Drafts a change without making it. Throws a Refusal if the change would not be allowed. */
export async function draftAction(db: Database, id: string, analyst: string, draft: Draft): Promise<Proposal> {
  const incident = await find(db, id);
  const { from, to } = plan(incident, draft, analyst);
  const { results } = await db.prepare("SELECT id FROM evidence WHERE incident_id = ?").bind(id).all<{ id: string }>();
  const evidence = results.map((row) => row.id);
  const { action, value, reason } = draft;
  return { id: crypto.randomUUID(), incident: id, action, value, reason, from, to, revision: incident.revision, evidence };
}

/** Logs that a person turned down a proposal. */
export async function rejectProposal(db: D1Database, id: string, person: Person, proposal: string): Promise<void> {
  await find(db, id);
  if (typeof proposal !== "string" || !/^[\w-]{1,40}$/.test(proposal)) throw new Refusal(400, "unknown proposal");
  await addToLog(db, { subject: id, event: "proposal_rejected", actor: person.name, detail: { proposal } });
}

/** Returns an incident's history, oldest first. Questions and answers are shown only to the person who asked. */
export async function getTimeline(db: Database, id: string, reader: Person): Promise<TimelineEntry[]> {
  const { results } = await db
    .prepare("SELECT event, actor, detail, created_at FROM audit WHERE subject = ? ORDER BY position")
    .bind(id)
    .all<Omit<TimelineEntry, "detail"> & { detail: string }>();
  return results.flatMap(({ detail, ...entry }) => {
    const { asked_by, ...shown } = JSON.parse(detail);
    return asked_by && asked_by !== reader.key ? [] : [{ ...entry, detail: shown }];
  });
}
