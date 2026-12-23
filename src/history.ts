/** The shared list of chats in the database: every visitor sees every chat. */
import type { Person } from "./identity.ts";
import type { Database } from "./queries.ts";
import type { ChatMessage, ChatSummary, IncidentSummary } from "./shared.ts";

const TITLE_LENGTH = 80;
const CHATS_LISTED = 50;
const MATCHES_READ = 200; // several messages of one chat may match

type Row = Omit<ChatSummary, "mine"> & { owner_key: string };

/** Prepares a chat for a reader, without the starter's key. */
function summary({ owner_key, ...chat }: Row, reader: Person | null): ChatSummary {
  return { ...chat, mine: owner_key === reader?.key };
}

/** Returns the newest chats that are not archived. With search words, only chats with a message that has them all. */
export async function listChats(db: Database, reader: Person | null, words?: string): Promise<ChatSummary[]> {
  if (!words?.trim()) {
    const { results } = await db
      .prepare(
        `SELECT id, title, owner, owner_key, updated_at FROM chats WHERE archived_at IS NULL
         ORDER BY updated_at DESC, id LIMIT ${CHATS_LISTED}`,
      )
      .all<Row>();
    return results.map((row) => summary(row, reader));
  }
  // Each word is quoted, so that none is read as a search command
  const query = (words.match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => `"${word}"*`).join(" ");
  if (!query) return [];
  const { results } = await db
    .prepare(
      `SELECT c.id, title, owner, owner_key, updated_at, snippet(message_search, 0, '', '', '...', 16) AS excerpt
       FROM message_search JOIN messages m ON m.id = message_search.rowid JOIN chats c ON c.id = m.chat_id
       WHERE message_search MATCH ? AND archived_at IS NULL ORDER BY rank LIMIT ${MATCHES_READ}`,
    )
    .bind(query)
    .all<Row>();
  const best = new Map<string, ChatSummary>();
  for (const row of results) if (!best.has(row.id)) best.set(row.id, summary(row, reader));
  return [...best.values()].slice(0, CHATS_LISTED);
}

/** Returns the chats that covered an incident, including archived ones. */
export async function chatsAbout(db: Database, reader: Person, incident: string): Promise<ChatSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT id, title, owner, owner_key, updated_at FROM chats JOIN chat_incidents ON chat_id = id
       WHERE incident_id = ? ORDER BY updated_at DESC, id LIMIT ${CHATS_LISTED}`,
    )
    .bind(incident)
    .all<Row>();
  return results.map((row) => summary(row, reader));
}

/** Adds a message to the list's searchable copy. The first question becomes the chat's title. */
export async function saveMessage(
  db: D1Database,
  chat: string,
  person: Person,
  role: ChatMessage["role"],
  content: string,
  incidents: string[] = [],
): Promise<void> {
  const now = Date.now();
  await db.batch([
    db
      .prepare(
        `INSERT INTO chats (id, owner, owner_key, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at`,
      )
      .bind(chat, person.name, person.key, content.slice(0, TITLE_LENGTH), now, now),
    db.prepare("INSERT INTO messages (chat_id, role, content, created_at) VALUES (?, ?, ?, ?)").bind(chat, role, content, now),
    db
      .prepare("INSERT OR IGNORE INTO chat_incidents SELECT ?, id FROM incidents WHERE id IN (SELECT value FROM json_each(?))")
      .bind(chat, JSON.stringify(incidents)),
  ]);
}

/** Hides a chat from the list. Returns whether it was allowed: only the person who started a chat may archive it. */
export async function archiveChat(db: D1Database, chat: string, person: Person): Promise<boolean> {
  const { meta } = await db
    .prepare("UPDATE chats SET archived_at = ? WHERE id = ? AND owner_key = ?")
    .bind(Date.now(), chat, person.key)
    .run();
  return meta.changes > 0;
}

/** Brings saved messages up to date: the details of listed incidents, and what became of proposals. */
export async function withCurrentStatus(db: Database, messages: ChatMessage[]): Promise<ChatMessage[]> {
  const proposals = messages.flatMap((message) => message.proposals);
  if (proposals.length) {
    const { results } = await db
      .prepare(
        `SELECT event, detail ->> 'proposal' AS id FROM audit
         WHERE subject IN (SELECT value FROM json_each(?)) AND event <> 'proposed' AND detail ->> 'proposal' IS NOT NULL`,
      )
      .bind(JSON.stringify(proposals.map(({ incident }) => incident)))
      .all<{ event: string; id: string }>();
    const outcomes = new Map(
      results.map(({ id, event }) => [id, event === "proposal_rejected" ? "rejected" : "confirmed"] as const),
    );
    for (const proposal of proposals) proposal.outcome = outcomes.get(proposal.id);
  }
  const ids = new Set(messages.flatMap(({ lists }) => lists.flatMap((page) => page.incidents.map(({ id }) => id))));
  if (!ids.size) return messages;
  const { results } = await db
    .prepare(
      `SELECT id, severity, status, verdict, score, suggested_type FROM incidents
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify([...ids]))
    .all<Partial<IncidentSummary>>();
  const current = new Map(results.map((row) => [row.id, row]));
  return messages.map((message) => ({
    ...message,
    lists: message.lists.map((page) => ({
      ...page,
      incidents: page.incidents.map((incident) => ({ ...incident, ...current.get(incident.id) })),
    })),
  }));
}
