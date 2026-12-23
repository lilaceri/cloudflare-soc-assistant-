/** The audit log. Entries are only ever added, and each holds a hash of the one before, so that edits can be detected. */

/** Something that happened to an incident or in a chat. */
export interface AuditEvent {
  /** The incident ID, or the chat ID if no incident is involved. */
  subject: string;
  event: string;
  /** Who did it: a visitor's name, `Detector` or `Llama`. */
  actor: string;
  detail: object;
}

/** Where a subject's history ends. */
export interface LastEntry {
  position: number;
  hash: string;
}

const TRIES = 5;

/** Returns an entry's hash, which covers everything in it and the hash before it. */
async function hashOf(values: unknown[]): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(values)));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** One saved entry. */
export interface AuditRow {
  subject: string;
  position: number;
  event: string;
  actor: string;
  detail: string;
  created_at: number;
  previous_hash: string;
  hash: string;
}

/** Returns the entry that follows `last`. */
async function rowAfter(last: LastEntry | null, { subject, event, actor, detail }: AuditEvent, now: number): Promise<AuditRow> {
  const row = {
    subject,
    position: (last?.position ?? 0) + 1,
    event,
    actor,
    detail: JSON.stringify(detail),
    created_at: now,
    previous_hash: last?.hash ?? "",
  };
  return { ...row, hash: await hashOf(Object.values(row)) };
}

/** Returns new histories, for events in the order in which they happened. */
export async function newHistories(events: (AuditEvent & { at: number })[]): Promise<AuditRow[]> {
  const last = new Map<string, AuditRow>();
  const rows: AuditRow[] = [];
  for (const { at, ...event } of events) {
    const row = await rowAfter(last.get(event.subject) ?? null, event, at);
    last.set(event.subject, row);
    rows.push(row);
  }
  return rows;
}

/** Prepares an entry that follows `last`, to be saved together with the change it records. */
export async function auditEntry(
  db: D1Database,
  event: AuditEvent,
  last: LastEntry | null,
  now: number,
): Promise<D1PreparedStatement> {
  return db
    .prepare(
      "INSERT INTO audit (subject, position, event, actor, detail, created_at, previous_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(...Object.values(await rowAfter(last, event, now)));
}

/** Finds the end of a subject's history. */
export async function lastEntry(db: D1Database, subject: string): Promise<LastEntry | null> {
  return db.prepare("SELECT position, hash FROM audit WHERE subject = ? ORDER BY position DESC LIMIT 1").bind(subject).first();
}

/** Adds one entry. If someone else adds one at the same moment, it tries again after theirs. */
export async function addToLog(db: D1Database, event: AuditEvent, now = Date.now()): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await (await auditEntry(db, event, await lastEntry(db, event.subject), now)).run();
      return;
    } catch (error) {
      if (attempt === TRIES || !String(error).includes("UNIQUE")) throw error;
    }
  }
}

/**
 * Checks a subject's history. Returns the position of the first altered, moved or out-of-place entry, or null if all is well.
 * Removing the newest entries cannot be detected, because nothing follows them.
 */
export async function findTampering(db: D1Database, subject: string): Promise<number | null> {
  const { results } = await db
    .prepare(
      `SELECT subject, position, event, actor, detail, created_at, previous_hash, hash
       FROM audit WHERE subject = ? ORDER BY position`,
    )
    .bind(subject)
    .all<{ position: number; previous_hash: string; hash: string }>();
  let previous = "";
  for (const [index, { hash, ...entry }] of results.entries()) {
    const linked = entry.position === index + 1 && entry.previous_hash === previous;
    if (!linked || hash !== (await hashOf(Object.values(entry)))) return entry.position;
    previous = hash;
  }
  return null;
}
