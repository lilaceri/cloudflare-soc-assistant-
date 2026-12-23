/** Saves alerts as incidents in the database. */
import { type Alert, SEVERITIES, type Severity, severityOf } from "./detect.ts";
import type { StoredEvent } from "./ingest.ts";
import type { Model } from "./score.ts";

/** The most evidence kept for one incident, in characters. */
export const EVIDENCE_LIMIT = 200_000;

/** The most requests kept from one window. */
const EVIDENCE_EVENTS = 100;

/** Returns a short ID that is always the same for the same alert. */
async function incidentId(run: string, alert: Alert): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${run}|${alert.client_ip}|${alert.end}`));
  return `INC-${[...new Uint8Array(hash.slice(0, 4))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** Returns a window's requests as JSON, leaving out the last ones if they do not fit. */
function evidenceText(alert: Alert, events: StoredEvent[], room: number): string {
  const kept: string[] = [];
  let size = 2; // the brackets
  for (const i of alert.members.slice(0, EVIDENCE_EVENTS)) {
    const { payload: _, ...request } = events[i];
    const text = JSON.stringify(request);
    size += text.length + 1;
    if (size > room) break;
    kept.push(text);
  }
  return `[${kept}]`;
}

/**
 * Saves alerts. A client's alerts join its open incident from the same run, or start a new one.
 * Saving the same alerts again changes nothing.
 *
 * @param run - The simulation run, so that a replay does not join incidents from an earlier run.
 * @param events - The traffic that the alerts' members refer to.
 * @param now - The current time, in milliseconds since 1970.
 */
export async function saveAlerts(
  db: D1Database,
  model: Model & { evaluation?: unknown },
  run: string,
  alerts: Alert[],
  events: StoredEvent[],
  now: number,
): Promise<void> {
  if (!alerts.length) return;
  const writes = [
    db
      .prepare("INSERT OR IGNORE INTO model_versions (version, threshold, evaluation, created_at) VALUES (?, ?, ?, ?)")
      .bind(model.version, model.threshold, JSON.stringify(model.evaluation ?? {}), now),
  ];
  for (const [client, theirs] of Map.groupBy(alerts, (alert) => alert.client_ip)) {
    const highest = theirs.reduce((a, b) => (b.score > a.score ? b : a));
    const open = await db
      .prepare(
        `SELECT id, attack_type, score, severity, (SELECT coalesce(sum(length(content)), 0) FROM evidence WHERE incident_id = i.id) AS used
         FROM incidents i WHERE client_ip = ? AND run = ? AND status <> 'closed'`,
      )
      .bind(client, run)
      .first<{ id: string; attack_type: Alert["group"]; score: number; severity: Severity; used: number }>();
    if (open && highest.score <= open.score) continue;
    const id = open?.id ?? (await incidentId(run, theirs[0]));
    const reasons = JSON.stringify(highest.reasons);
    if (open) {
      const severity = severityOf(open.attack_type, highest.score);
      const raised = SEVERITIES.indexOf(severity) > SEVERITIES.indexOf(open.severity) ? severity : open.severity;
      writes.push(
        db
          .prepare(
            `UPDATE incidents SET score = ?, reasons = ?, explanation = NULL, suggested_type = NULL, severity = CASE status WHEN 'new' THEN ? ELSE severity END,
             revision = revision + 1, updated_at = ? WHERE id = ?`,
          )
          .bind(highest.score, reasons, raised, now, id),
      );
    } else {
      const { group } = theirs[0]; // the first alert names the attack best
      writes.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO incidents
             (id, run, client_ip, attack_type, severity, score, threshold, model_version, reasons, detected_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            run,
            client,
            group,
            severityOf(group, highest.score),
            highest.score,
            model.threshold,
            model.version,
            reasons,
            now,
            now,
          ),
      );
    }
    const content = evidenceText(highest, events, EVIDENCE_LIMIT - (open?.used ?? 0));
    if (content !== "[]") {
      writes.push(
        db
          .prepare("INSERT OR IGNORE INTO evidence (id, incident_id, kind, content, created_at) VALUES (?, ?, 'traffic', ?, ?)")
          .bind(`${id}-${highest.end}`, id, content, now),
      );
    }
  }
  await db.batch(writes); // all or nothing
}
