/** The Chat Durable Object: one saved conversation, which every visitor can read and continue. */

import { DurableObject } from "cloudflare:workers";
import { addNeurons, noteIfUsedUp } from "./allowance.ts";
import { answer, type TextModel } from "./assistant.ts";
import { addToLog } from "./audit.ts";
import type { ExampleMessage } from "./demo.ts";
import { connect } from "./graph.ts";
import { saveMessage } from "./history.ts";
import type { Person } from "./identity.ts";
import type { Env } from "./index.ts";
import { languageModel } from "./llm.ts";
import type { ChatHistory, ChatMessage, ChatSummary, IncidentPage, Proposal, ToolUse } from "./shared.ts";
import { startSync } from "./sync.ts";

/** What comes along with a question. */
export interface Situation {
  /** The analyst's time zone, such as `Europe/London`. */
  timeZone: string;
  /** The incident that the analyst has open. */
  openIncident?: string;
  /** The chat's own ID. */
  chat: string;
  /** Who asks. */
  person: Person;
}

/** The longest question, in characters. */
export const QUESTION_LIMIT = 2_000;

export class Chat extends DurableObject<Env> {
  /** The LLM. Tests replace it. */
  ai: TextModel = languageModel(this.env);
  private answering = false;
  /** Whether a reset came while an answer was being written. */
  private replaced = false;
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
      const { lists = [], tools = [], chats = [], proposals = [], author } = JSON.parse(detail);
      return { ...message, lists, tools, chats, proposals, author };
    });
    return { messages, answering: this.answering };
  }

  /** Replaces all messages, for a reset of the demo. An answer that is still being written is not saved. */
  async restore(messages: ExampleMessage[], now: number): Promise<void> {
    this.replaced = this.answering;
    this.sql.exec("DELETE FROM messages");
    for (const { role, content, author, ago } of messages) {
      const detail = JSON.stringify({ author });
      this.sql.exec(
        "INSERT INTO messages (role, content, detail, created_at) VALUES (?, ?, ?, ?)",
        role,
        content,
        detail,
        now - ago,
      );
    }
  }

  /** Saves a question and streams the answer as server-sent events. The answer is saved even if nobody reads the stream. */
  async ask(question: string, situation: Situation): Promise<ReadableStream<Uint8Array>> {
    check(question, situation);
    const { openIncident } = situation;
    if (this.answering) throw new Error("the assistant is still answering the last question");
    this.answering = true;
    try {
      await this.record("user", question, situation, openIncident ? [openIncident] : [], {});
    } catch (error) {
      this.answering = false;
      throw error;
    }
    const { readable, writable } = new IdentityTransformStream();
    this.ctx.waitUntil(this.reply(situation, writable.getWriter()));
    return readable;
  }

  /** Writes the answer to the stream, then saves it. */
  private async reply(situation: Situation, writer: WritableStreamDefaultWriter<Uint8Array>): Promise<void> {
    const { timeZone, openIncident, chat } = situation;
    const encoder = new TextEncoder();
    /** Sends one event. It does not wait for the reader, who may have gone. */
    const send = (data: string) => void writer.write(encoder.encode(`data: ${data}\n\n`)).catch(() => undefined);
    let content = "";
    const detail = {
      tools: [] as ToolUse[],
      lists: [] as IncidentPage[],
      chats: [] as ChatSummary[],
      proposals: [] as Proposal[],
      neurons: 0,
    };
    try {
      const { messages } = await this.history();
      const context = { now: new Date(), timeZone, chat, analyst: situation.person.name, cypher: connect(this.env) };
      for await (const piece of answer(this.ai, this.env.DB, messages, context, openIncident)) {
        send(JSON.stringify(piece));
        if ("response" in piece) content += piece.response;
        else if ("tool" in piece) detail.tools.push(piece);
        else if ("incidents" in piece) detail.lists.push(piece.incidents);
        else if ("proposal" in piece) {
          detail.proposals.push(piece.proposal);
          const { id, incident, action, from, to, reason } = piece.proposal;
          const drafted = { proposal: id, action, from, to, reason };
          await addToLog(this.env.DB, { subject: incident, event: "proposed", actor: "Llama", detail: drafted });
        } else if ("chats" in piece) detail.chats.push(...piece.chats);
        else detail.neurons = piece.neurons;
      }
    } catch (error) {
      console.error("the assistant failed:", error);
      const used = await noteIfUsedUp(this.env.DB, error);
      const reason = used
        ? "Today's free LLM allowance is used up. It comes back soon after 00:00 UTC. Incidents and evidence still work."
        : "The assistant could not answer. Please ask again.";
      send(JSON.stringify({ error: reason }));
    }
    await addNeurons(this.env.DB, detail.neurons).catch((error) => console.error("neurons not counted:", error));
    const written = content || detail.lists.length || detail.chats.length || detail.proposals.length;
    if (written && !this.replaced) {
      const looked = detail.tools.flatMap(({ input }) => input.match(/INC-\w+/g) ?? []);
      await this.record("assistant", content, situation, looked, detail).catch((error) =>
        console.error("answer not saved:", error),
      );
    }
    if (openIncident) this.ctx.waitUntil(startSync(this.env, [openIncident]));
    this.answering = false;
    this.replaced = false;
    send("[DONE]");
    await writer.close().catch(() => undefined);
  }

  /** Saves a message here, in the shared list and in the audit log. */
  private async record(
    role: ChatMessage["role"],
    content: string,
    { chat, person, openIncident }: Situation,
    incidents: string[],
    detail: { tools?: ToolUse[] },
  ): Promise<void> {
    const { DB } = this.env;
    await saveMessage(DB, chat, person, role, content, incidents);
    const asked = role === "user";
    this.sql.exec(
      "INSERT INTO messages (role, content, detail, created_at) VALUES (?, ?, ?, ?)",
      role,
      content,
      JSON.stringify(asked ? { author: person.name } : detail),
      Date.now(),
    );
    const known = openIncident && (await DB.prepare("SELECT id FROM incidents WHERE id = ?").bind(openIncident).first());
    await addToLog(DB, {
      subject: known ? openIncident : chat,
      event: asked ? "question" : "answer",
      actor: asked ? person.name : "Llama",
      detail: { chat, text: content, tools: detail.tools ?? [], asked_by: person.key },
    });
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
