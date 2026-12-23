/** Saves alerts as incidents in the database. */
import { auditEntry, lastEntry } from "./audit.ts";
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
 * @returns The IDs of the incidents that are new or have changed.
 */
export async function saveAlerts(
  db: D1Database,
  model: Model & { evaluation?: unknown },
  run: string,
  alerts: Alert[],
  events: StoredEvent[],
  now: number,
): Promise<string[]> {
  const changed: string[] = [];
  if (!alerts.length) return changed;
  const writes = [
    db
      .prepare("INSERT OR IGNORE INTO model_versions (version, threshold, evaluation, created_at) VALUES (?, ?, ?, ?)")
      .bind(model.version, model.threshold, JSON.stringify(model.evaluation ?? {}), now),
  ];
  for (const [client, theirs] of Map.groupBy(alerts, (alert) => alert.client_ip)) {
    const highest = theirs.reduce((a, b) => (b.score > a.score ? b : a));
    const open = await db
      .prepare(
        `SELECT id, attack_type, score, severity, status, (SELECT coalesce(sum(length(content)), 0) FROM evidence WHERE incident_id = i.id) AS used
         FROM incidents i WHERE client_ip = ? AND run = ? AND status <> 'closed'`,
      )
      .bind(client, run)
      .first<{ id: string; attack_type: Alert["group"]; score: number; severity: Severity; status: string; used: number }>();
    if (open && highest.score <= open.score) continue;
    const id = open?.id ?? (await incidentId(run, theirs[0]));
    const last = await lastEntry(db, id);
    if (!open && last) continue; // this round was saved before, and the incident has since been closed
    changed.push(id);
    const reasons = JSON.stringify(highest.reasons);
    /** Prepares this detection's entry in the audit log. */
    const log = (event: string, severity: Severity) => {
      const detail = { score: highest.score, severity, model_version: model.version };
      return auditEntry(db, { subject: id, event, actor: "Detector", detail }, last, now);
    };
    if (open) {
      const severity = severityOf(open.attack_type, highest.score);
      const raised = SEVERITIES.indexOf(severity) > SEVERITIES.indexOf(open.severity) ? severity : open.severity;
      const shown = open.status === "new" ? raised : open.severity; // a person's choice stays
      writes.push(await log("score_raised", shown));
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
      writes.push(await log("detected", severityOf(group, highest.score)));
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
  return changed;
}
