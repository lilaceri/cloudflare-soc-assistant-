/** Adds made-up incidents to the test database. */

/** Adds an incident with one piece of evidence, whose ID is the incident's ID followed by `-1`. */
export async function addIncident(
  db: D1Database,
  id: string,
  fields: Record<string, string | number | null> = {},
): Promise<void> {
  const row = {
    id,
    client_ip: "198.18.0.1",
    attack_type: "scanning",
    severity: "low",
    score: 1,
    threshold: 0,
    model_version: "m",
    reasons: "[]",
    detected_at: 0,
    updated_at: 0,
    ...fields,
  };
  const columns = Object.keys(row);
  const requests = JSON.stringify([{ method: "GET", path: "/admin", status: 404 }]);
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO model_versions (version, threshold, evaluation, created_at) VALUES ('m', 0, '{}', 0)"),
    db.prepare(`INSERT INTO incidents (${columns}) VALUES (${columns.map(() => "?")})`).bind(...Object.values(row)),
    db
      .prepare("INSERT INTO evidence (id, incident_id, kind, content, created_at) VALUES (?, ?, 'traffic', ?, 0)")
      .bind(`${id}-1`, id, requests),
  ]);
}
