/** The chat panel. Plain JavaScript in the style of Cloudflare's llm-chat-app-template. */
import type { ChatHistory, ChatMessage, IncidentPage } from "../../src/shared";
import { words } from "./format";

/** What the page can do with a chat panel. */
export interface ChatPanel {
  /** Tells the assistant which incident the analyst has open. */
  setIncident(id?: string): void;
  /** Removes the panel. */
  close(): void;
}

/** The server refused a question. Any other error means that the connection dropped. */
class Refused extends Error {}

/** One event of a streamed answer. */
interface Piece {
  response?: string;
  incidents?: IncidentPage;
  error?: string;
}

const CHAT_KEY = "chat";
const GREETING = 'Ask about the incidents, for example "What incidents have happened today?"';

/** Creates an element. Text is always set as text, never as HTML, because it may come from an attacker. */
function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/** Builds a list of incidents from the database records. */
function incidentList({ total, incidents }: IncidentPage, onIncident: (id: string) => void): HTMLElement {
  const cut = total > incidents.length ? `, showing the newest ${incidents.length}` : "";
  const box = make("div", "incident-list");
  box.append(make("strong", "", `${total} ${total === 1 ? "incident" : "incidents"}${cut}`));
  const list = make("ul");
  for (const { id, severity, attack_type, client_ip, status } of incidents) {
    const line = make("li");
    const button = make("button", "link", id);
    button.type = "button";
    button.onclick = () => onIncident(id);
    line.append(button, ` ${severity}, ${words(attack_type)}, ${client_ip}, ${words(status)}`);
    list.append(line);
  }
  box.append(list);
  return box;
}

/** Reads a streamed answer. Throws if it stops before the end. */
async function* readPieces(stream: ReadableStream<Uint8Array>): AsyncGenerator<Piece> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error("the answer stopped early");
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const event of events) {
      if (event === "data: [DONE]") return;
      yield JSON.parse(event.slice("data: ".length));
    }
  }
}

/** Builds the chat panel inside an element and loads the analyst's current chat. */
export function openChat(root: HTMLElement, onIncident: (id: string) => void, retryMs = 2_000): ChatPanel {
  const messages = make("div", "chat-messages");
  const typing = make("div", "typing-indicator", "The assistant is thinking...");
  const form = make("form", "message-input");
  const input = make("textarea");
  const send = make("button", "send-button", "Send");
  const fresh = make("button", "new-chat", "New chat");
  let incident: string | undefined;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  input.placeholder = "Type your question here...";
  input.setAttribute("aria-label", "Question");
  input.maxLength = 2_000;
  input.rows = 2;
  messages.setAttribute("aria-live", "polite");
  fresh.type = "button";
  form.append(input, send);
  root.replaceChildren(fresh, messages, typing, form);

  /** Returns the address of the current chat, which this browser remembers. */
  const address = () => {
    const id = localStorage.getItem(CHAT_KEY) ?? crypto.randomUUID();
    localStorage.setItem(CHAT_KEY, id);
    return `/api/chats/${id}/messages`;
  };
  /** Allows or prevents questions. */
  const setBusy = (busy: boolean) => {
    input.disabled = send.disabled = fresh.disabled = busy;
    typing.classList.toggle("visible", busy);
  };
  /** Adds a message, and returns ways to add to it. */
  const add = (role: ChatMessage["role"], content = "") => {
    const box = make("div", `message ${role}-message`);
    const text = make("p", "", content);
    box.append(text);
    messages.append(box);
    const scroll = () => {
      messages.scrollTop = messages.scrollHeight;
    };
    scroll();
    return {
      addText(more: string) {
        text.textContent += more;
        scroll();
      },
      addList(page: IncidentPage) {
        text.before(incidentList(page, onIncident));
        scroll();
      },
    };
  };

  /** Shows the saved chat, and checks again while an answer is being written or the server is out of reach. */
  async function load(): Promise<void> {
    setBusy(true);
    let answering = true;
    try {
      const response = await fetch(address());
      if (!response.ok) throw new Error("could not load the chat");
      const history = (await response.json()) as ChatHistory;
      if (closed) return;
      messages.replaceChildren();
      add("assistant", GREETING);
      for (const { role, content, lists } of history.messages) {
        const message = add(role, content);
        for (const page of lists) message.addList(page);
      }
      answering = history.answering;
    } catch {
      // Tried again below
    }
    if (closed) return;
    if (answering) timer = setTimeout(load, retryMs);
    else setBusy(false);
  }

  /** Sends a question and shows the answer as it is written. */
  async function ask(question: string): Promise<void> {
    setBusy(true);
    add("user", question);
    try {
      const body = { question, incident, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
      const response = await fetch(address(), { method: "POST", body: JSON.stringify(body) });
      if (!response.ok || !response.body) throw new Refused(((await response.json()) as { error: string }).error);
      let message: ReturnType<typeof add> | undefined;
      for await (const piece of readPieces(response.body)) {
        if (closed) return;
        if (!piece.response && !piece.incidents && !piece.error) continue;
        message ??= add("assistant");
        if (piece.incidents) message.addList(piece.incidents);
        else message.addText(piece.response ?? piece.error ?? "");
      }
    } catch (error) {
      if (closed) return;
      if (!(error instanceof Refused)) return load(); // the backend finishes and saves the answer
      add("assistant", error.message);
    }
    setBusy(false);
    input.focus();
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question || input.disabled) return;
    input.value = "";
    ask(question);
  };
  input.onkeydown = (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit();
  };
  fresh.onclick = () => {
    localStorage.removeItem(CHAT_KEY);
    load();
  };
  load();

  return {
    setIncident(id) {
      incident = id;
    },
    close() {
      closed = true;
      clearTimeout(timer);
      root.replaceChildren();
    },
  };
}
