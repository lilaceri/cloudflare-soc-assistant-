/** Reads incidents. Nothing here can change them, so the assistant may use it too. */
import type { Evidence, Incident, IncidentPage, IncidentSummary } from "./shared.ts";

/** What to list. Every part is optional. Times are milliseconds since 1970: from the start, up to but not including the end. */
export interface IncidentFilter {
  from?: number;
  to?: number;
  severity?: string;
  status?: string;
}

/** The most incidents returned at once. The total is always exact. */
export const LIST_LIMIT = 200;

/** The columns of an IncidentSummary. */
export const SUMMARY = "id, client_ip, attack_type, suggested_type, severity, status, verdict, score, detected_at";

/** Returns the newest incidents that match a filter, and exactly how many match. */
export async function listIncidents(db: Database, filter: IncidentFilter, limit = LIST_LIMIT): Promise<IncidentPage> {
  const conditions = [
    ["detected_at >= ?", filter.from],
    ["detected_at < ?", filter.to],
    ["severity = ?", filter.severity],
    ["status = ?", filter.status],
  ].filter(([, value]) => value !== undefined);
  const where = conditions.length ? `WHERE ${conditions.map(([sql]) => sql).join(" AND ")}` : "";
  const values = conditions.map(([, value]) => value);
  const [groups, list] = await db.batch([
    db.prepare(`SELECT severity, count(*) AS n FROM incidents ${where} GROUP BY severity`).bind(...values),
    db.prepare(`SELECT ${SUMMARY} FROM incidents ${where} ORDER BY detected_at DESC, id LIMIT ?`).bind(...values, limit),
  ]);
  const counts = Object.fromEntries(
    (groups.results as { severity: string; n: number }[]).map(({ severity, n }) => [severity, n]),
  );
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return { total, counts, incidents: list.results as IncidentSummary[] };
}

/** Returns one incident, or null if there is none with this ID. */
export async function getIncident(db: Database, id: string): Promise<Incident | null> {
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
export async function getEvidence(db: Database, id: string): Promise<Evidence[]> {
  const { results } = await db
    .prepare("SELECT id, content, created_at FROM evidence WHERE incident_id = ? ORDER BY created_at, id")
    .bind(id)
    .all<{ id: string; content: string; created_at: number }>();
  return results.map(({ id, content, created_at }) => ({ id, created_at, requests: JSON.parse(content) }));
}

/** Returns the newest model version and its last evaluation, or null before the first incident. */
export async function getModel(db: Database): Promise<{ version: string; threshold: number; evaluation: object } | null> {
  const row = await db
    .prepare("SELECT version, threshold, evaluation FROM model_versions ORDER BY created_at DESC LIMIT 1")
    .first<{ version: string; threshold: number; evaluation: string }>();
  return row && { ...row, evaluation: JSON.parse(row.evaluation) };
}

/** The part of the database that queries need. */
export type Database = Pick<D1Database, "prepare" | "batch">;

/** Returns a view of the database that refuses anything but reading. */
export function readOnly(db: Database): Database {
  return {
    prepare(sql) {
      if (!/^\s*SELECT\b[^;]*$/i.test(sql)) throw new Error("this view of the database is read-only");
      return db.prepare(sql);
    },
    batch: (statements) => db.batch(statements),
  };
}
