/** Sets the demo back to its starting state: an example history of about two weeks. */
import { newHistories } from "./audit.ts";
import type { Chat } from "./chat.ts";

/** Rows to restore. Each has `ago`, in milliseconds before the reset, in place of its time. */
export interface History {
  model: { version: string; threshold: number; evaluation: string };
  incidents: (Record<string, string | number | null> & { id: string; ago: number; updated_ago: number })[];
  evidence: { id: string; incident_id: string; content: string; ago: number }[];
  decisions: {
    id: string;
    incident_id: string;
    action: string;
    old_value: string;
    new_value: string;
    reason: string;
    analyst: string;
    ago: number;
  }[];
  chats: { id: string; title: string; owner: string; incident: string; messages: ExampleMessage[] }[];
  audit: { subject: string; event: string; actor: string; detail: object; ago: number }[];
}

/** One message of an example chat. */
export interface ExampleMessage {
  role: "user" | "assistant";
  content: string;
  author?: string;
  ago: number;
}

/** Emptied by a reset, in an order that keeps every reference valid. The count of used neurons stays, because it is still true. */
const TABLES = ["packs", "chat_incidents", "messages", "chats", "audit", "decisions", "evidence", "incidents"];

/** Prepares one statement that adds many rows, because the free plan limits the number of queries. */
function insert(db: D1Database, table: string, rows: object[]): D1PreparedStatement {
  const columns = Object.keys(rows[0] ?? {});
  const values = columns.map((column) => `value ->> '${column}'`);
  return db.prepare(`INSERT OR IGNORE INTO ${table} (${columns}) SELECT ${values} FROM json_each(?)`).bind(JSON.stringify(rows));
}

/** Deletes all incidents, chats, decisions and logs, and puts the example history in their place. */
export async function restore(db: D1Database, chats: DurableObjectNamespace<Chat>, history: History, now: number): Promise<void> {
  /** Turns a row's age into a time. */
  const dated = <T extends { ago: number }>({ ago, ...row }: T) => ({ ...row, created_at: now - ago });
  const { results } = await db.prepare("SELECT id FROM chats").all<{ id: string }>();
  await Promise.all(results.map(({ id }) => chats.get(chats.idFromName(id)).restore([], now)));
  const incidents = history.incidents.map(({ ago, updated_ago, ...row }) => {
    return { ...row, detected_at: now - ago, updated_at: now - updated_ago };
  });
  const talks = history.chats.map(({ id, title, owner, messages }) => {
    return { id, title, owner, created_at: now - messages[0].ago, updated_at: now - (messages.at(-1) ?? messages[0]).ago };
  });
  const messages = history.chats.flatMap((chat) =>
    chat.messages.map(({ role, content, ago }) => ({ chat_id: chat.id, role, content, created_at: now - ago })),
  );
  const audit = await newHistories(history.audit.map(({ ago, ...event }) => ({ ...event, at: now - ago })));
  const rows: [string, object[]][] = [
    ["model_versions", [{ ...history.model, created_at: now }]],
    ["incidents", incidents],
    ["evidence", history.evidence.map((row) => dated({ ...row, kind: "traffic" }))],
    ["decisions", history.decisions.map(dated)],
    ["chats", talks],
    ["messages", messages],
    ["chat_incidents", history.chats.map(({ id, incident }) => ({ chat_id: id, incident_id: incident }))],
    ["audit", audit],
  ];
  await db.batch([
    ...TABLES.map((table) => db.prepare(`DELETE FROM ${table}`)),
    ...rows.filter(([, list]) => list.length).map(([table, list]) => insert(db, table, list)),
  ]); // all or nothing
  await Promise.all(history.chats.map(({ id, messages }) => chats.get(chats.idFromName(id)).restore(messages, now)));
}

/** Whether a password is the owner's. Always false if none is stored. */
export async function isOwner(password: unknown, stored: string | undefined): Promise<boolean> {
  if (typeof password !== "string" || !stored) return false;
  const [given, wanted] = await Promise.all(
    [password, stored].map((text) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  );
  return crypto.subtle.timingSafeEqual(given, wanted); // takes equally long however close a guess is
}
