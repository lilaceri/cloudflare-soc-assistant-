/** The Chat Durable Object: one saved conversation of one person. */

import { DurableObject } from "cloudflare:workers";
import { answer, type TextModel } from "./assistant.ts";
import type { Env } from "./index.ts";
import type { ChatHistory, ChatMessage, IncidentPage, ToolUse } from "./shared.ts";

/** What the page sends along with a question. */
export interface Situation {
  /** The analyst's time zone, such as `Europe/London`. */
  timeZone: string;
  /** The incident that the analyst has open. */
  openIncident?: string;
}

/** The longest question, in characters. */
export const QUESTION_LIMIT = 2_000;

export class Chat extends DurableObject<Env> {
  /** The LLM. Tests replace it. */
  ai: TextModel = this.env.AI as unknown as TextModel;
  private answering = false;
  private readonly sql = this.ctx.storage.sql;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // detail holds the answer's tool calls, incident lists and neurons
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, role TEXT, content TEXT, detail TEXT, created_at INTEGER)",
    );
  }

  /** Returns all messages so far. */
  async history(): Promise<ChatHistory> {
    const rows = this.sql.exec<{ role: ChatMessage["role"]; content: string; detail: string; created_at: number }>(
      "SELECT role, content, detail, created_at FROM messages ORDER BY id",
    );
    const messages = rows.toArray().map(({ detail, ...message }) => {
      const { lists = [], tools = [] } = JSON.parse(detail);
      return { ...message, lists, tools };
    });
    return { messages, answering: this.answering };
  }

  /** Saves a question and streams the answer as server-sent events. The answer is saved even if nobody reads the stream. */
  async ask(question: string, situation: Situation): Promise<ReadableStream<Uint8Array>> {
    check(question, situation);
    if (this.answering) throw new Error("the assistant is still answering the last question");
    this.answering = true;
    this.save("user", question, {});
    const { readable, writable } = new IdentityTransformStream();
    this.ctx.waitUntil(this.reply(situation, writable.getWriter()));
    return readable;
  }

  /** Writes the answer to the stream, then saves it. */
  private async reply({ timeZone, openIncident }: Situation, writer: WritableStreamDefaultWriter<Uint8Array>): Promise<void> {
    const encoder = new TextEncoder();
    /** Sends one event. It does not wait for the reader, who may have gone. */
    const send = (data: string) => void writer.write(encoder.encode(`data: ${data}\n\n`)).catch(() => undefined);
    let content = "";
    const detail = { tools: [] as ToolUse[], lists: [] as IncidentPage[], neurons: 0 };
    try {
      const { messages } = await this.history();
      const context = { now: new Date(), timeZone };
      for await (const piece of answer(this.ai, this.env.DB, messages, context, openIncident)) {
        send(JSON.stringify(piece));
        if ("response" in piece) content += piece.response;
        else if ("tool" in piece) detail.tools.push(piece);
        else if ("incidents" in piece) detail.lists.push(piece.incidents);
        else detail.neurons = piece.neurons;
      }
    } catch (error) {
      console.error("the assistant failed:", error);
      const used = /4006|neurons/i.test(String(error));
      const reason = used
        ? "Today's free LLM allowance is used up. It resets at 00:00 UTC. Incidents and evidence still work."
        : "The assistant could not answer. Please ask again.";
      send(JSON.stringify({ error: reason }));
    }
    if (content || detail.lists.length) this.save("assistant", content, detail);
    this.answering = false;
    send("[DONE]");
    await writer.close().catch(() => undefined);
  }

  /** Adds a message to the chat. */
  private save(role: ChatMessage["role"], content: string, detail: object): void {
    this.sql.exec(
      "INSERT INTO messages (role, content, detail, created_at) VALUES (?, ?, ?, ?)",
      role,
      content,
      JSON.stringify(detail),
      Date.now(),
    );
  }
}

/** Refuses a question that is empty or too long, or a situation that is not real. */
function check(question: string, { timeZone, openIncident }: Situation): void {
  if (typeof question !== "string" || !question.trim() || question.length > QUESTION_LIMIT) {
    throw new Error(`a question must have 1 to ${QUESTION_LIMIT} characters`);
  }
  // It becomes part of the LLM's instructions, so it must be nothing but an ID
  if (openIncident !== undefined && !/^[\w-]{1,40}$/.test(openIncident)) throw new Error("unknown incident");
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    throw new Error("unknown time zone");
  }
}
