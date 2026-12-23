/** Reads incidents. Nothing here can change them, so the assistant may use it too. */
import type { Reason } from "./detect.ts";

/** What to list. Every part is optional. Times are milliseconds since 1970: from the start, up to but not including the end. */
export interface IncidentFilter {
  from?: number;
  to?: number;
  severity?: string;
  status?: string;
}

/** One line of the incident list. */
export interface IncidentSummary {
  id: string;
  client_ip: string;
  attack_type: string;
  suggested_type: string | null;
  severity: string;
  status: string;
  verdict: string | null;
  score: number;
  detected_at: number;
}

/** Everything stored about one incident, except its traffic. */
export interface Incident extends IncidentSummary {
  assignee: string | null;
  threshold: number;
  model_version: string;
  /** The model's last evaluation, measured on synthetic data. */
  evaluation: Record<string, number>;
  reasons: Reason[];
  explanation: string | null;
  revision: number;
  updated_at: number;
}

/** Requests saved as evidence. */
export interface Evidence {
  id: string;
  created_at: number;
  requests: Record<string, unknown>[];
}

/** The most incidents returned at once. The total is always exact. */
export const LIST_LIMIT = 200;

const SUMMARY = "id, client_ip, attack_type, suggested_type, severity, status, verdict, score, detected_at";

/** Returns the newest incidents that match a filter, and how many match in all. */
export async function listIncidents(
  db: D1Database,
  filter: IncidentFilter,
): Promise<{ total: number; incidents: IncidentSummary[] }> {
  const conditions = [
    ["detected_at >= ?", filter.from],
    ["detected_at < ?", filter.to],
    ["severity = ?", filter.severity],
    ["status = ?", filter.status],
  ].filter(([, value]) => value !== undefined);
  const where = conditions.length ? `WHERE ${conditions.map(([sql]) => sql).join(" AND ")}` : "";
  const values = conditions.map(([, value]) => value);
  const [count, list] = await db.batch([
    db.prepare(`SELECT count(*) AS total FROM incidents ${where}`).bind(...values),
    db.prepare(`SELECT ${SUMMARY} FROM incidents ${where} ORDER BY detected_at DESC, id LIMIT ${LIST_LIMIT}`).bind(...values),
  ]);
  return { total: (count.results[0] as { total: number }).total, incidents: list.results as IncidentSummary[] };
}

/** Returns one incident, or null if there is none with this ID. */
export async function getIncident(db: D1Database, id: string): Promise<Incident | null> {
  const row = await db
    .prepare(
      `SELECT i.id, client_ip, attack_type, suggested_type, severity, status, verdict, score, detected_at, assignee, i.threshold,
       model_version, evaluation, reasons, explanation, revision, updated_at
       FROM incidents i JOIN model_versions m ON m.version = i.model_version WHERE i.id = ?`,
    )
    .bind(id)
    .first<Incident & { evaluation: string; reasons: string }>();
  return row && { ...row, evaluation: JSON.parse(row.evaluation), reasons: JSON.parse(row.reasons) };
}

/** Returns an incident's saved requests, oldest first. */
export async function getEvidence(db: D1Database, id: string): Promise<Evidence[]> {
  const { results } = await db
    .prepare("SELECT id, content, created_at FROM evidence WHERE incident_id = ? ORDER BY created_at, id")
    .bind(id)
    .all<{ id: string; content: string; created_at: number }>();
  return results.map(({ id, content, created_at }) => ({ id, created_at, requests: JSON.parse(content) }));
}
