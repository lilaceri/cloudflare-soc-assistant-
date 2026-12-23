/** The chat panel. Plain JavaScript in the style of Cloudflare's llm-chat-app-template. */
import type { ChatHistory, ChatMessage, ChatSummary, IncidentPage, Proposal } from "../../src/shared";
import { call, visitorHeader } from "./api";
import { words } from "./format";

/** What the page can do with a chat panel. */
export interface ChatPanel {
  /** Tells the assistant which incident the analyst has open. */
  setIncident(id?: string): void;
  /** Shows another chat. */
  open(id: string): void;
  /** Removes the panel. */
  close(): void;
}

/** What the panel tells the page. */
export interface ChatEvents {
  /** The analyst chose an incident in an answer. */
  onIncident(id: string): void;
  /** An incident was changed. */
  onAction(id: string): void;
  /** Another chat is shown, or the current one has new messages. */
  onChange(chat: string): void;
}

/** The server refused a question. Any other error means that the connection dropped. */
class Refused extends Error {}

/** One event of a streamed answer. */
interface Piece {
  response?: string;
  incidents?: IncidentPage;
  chats?: ChatSummary[];
  proposal?: Proposal;
  error?: string;
}

const CHAT_KEY = "chat";
const NOTICE = "Everyone can read and continue every chat. Please do not type anything private.";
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

/** Builds the card for a drafted change. Nothing is sent until the analyst confirms or rejects it. */
function proposalCard(proposal: Proposal, { onIncident, onAction }: Pick<ChatEvents, "onIncident" | "onAction">): HTMLElement {
  const { id, incident, action, value, from, to, revision, evidence, outcome } = proposal;
  const card = make("div", "proposal");
  const title = make("strong", "", `${words(action)} `);
  const open = make("button", "link", incident);
  open.type = "button";
  open.onclick = () => onIncident(incident);
  title.append(open);
  const reason = make("textarea");
  reason.value = proposal.reason;
  reason.maxLength = 1_000;
  reason.setAttribute("aria-label", "Reason");
  const result = make("p");
  result.setAttribute("role", "status");
  const buttons = make("div", "controls");
  const confirm = make("button", "", "Confirm");
  const reject = make("button", "", "Reject");
  buttons.append(confirm, reject);
  const change = make("p", "", `Change: ${from ? `${from} to ` : ""}${to}`);
  card.append(title, change, make("small", "", `Evidence: ${evidence.join(", ")}`), reason, buttons, result);

  /** Shows what became of the change. */
  const settle = (text: string) => {
    buttons.remove();
    reason.disabled = true;
    result.textContent = text;
  };
  /** Sends the analyst's decision. */
  const decide = async (path: string, body: object, text: string) => {
    confirm.disabled = reject.disabled = true;
    try {
      await call(`/incidents/${incident}/${path}`, body);
      settle(text);
      onAction(incident);
    } catch (error) {
      result.textContent = (error as Error).message;
      confirm.disabled = reject.disabled = false;
    }
  };
  confirm.onclick = () => decide("actions", { action, value, reason: reason.value, revision, proposal: id }, "Confirmed");
  reject.onclick = () => decide("reject", { proposal: id }, "Rejected");
  if (outcome) settle(outcome === "confirmed" ? "Confirmed" : "Rejected");
  return card;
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
export function openChat(root: HTMLElement, { onIncident, onAction, onChange }: ChatEvents, retryMs = 2_000): ChatPanel {
  const messages = make("div", "chat-messages");
  const typing = make("div", "typing-indicator", "The assistant is thinking...");
  const form = make("form", "message-input");
  const input = make("textarea");
  const send = make("button", "send-button", "Send");
  const fresh = make("button", "new-chat", "New chat");
  let incident: string | undefined;
  let view = 0; // goes up when another chat is shown, so that late answers to the old one are ignored
  let timer: ReturnType<typeof setTimeout> | undefined;

  input.placeholder = "Type your question here...";
  input.setAttribute("aria-label", "Question");
  input.maxLength = 2_000;
  input.rows = 2;
  messages.setAttribute("aria-live", "polite");
  fresh.type = "button";
  form.append(input, send);
  const top = make("div", "chat-top");
  top.append(make("small", "", NOTICE), fresh);
  root.replaceChildren(top, messages, typing, form);

  /** Returns the current chat's ID, which this browser remembers. */
  const current = () => {
    const id = localStorage.getItem(CHAT_KEY) ?? crypto.randomUUID();
    localStorage.setItem(CHAT_KEY, id);
    return id;
  };
  /** Returns the address of the current chat. */
  const address = () => `/api/chats/${current()}/messages`;
  /** Allows or prevents questions. */
  const setBusy = (busy: boolean) => {
    input.disabled = send.disabled = busy;
    typing.classList.toggle("visible", busy);
  };
  /** Adds a message, and returns ways to add to it. */
  const add = (role: ChatMessage["role"], content = "", author = "") => {
    const box = make("div", `message ${role}-message`);
    const text = make("p", "", content);
    if (author) box.append(make("small", "author", author));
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
      addProposal(proposal: Proposal) {
        text.before(proposalCard(proposal, { onIncident, onAction }));
        scroll();
      },
      addChats(chats: ChatSummary[]) {
        const list = make("ul");
        for (const { id, title, owner } of chats) {
          const line = make("li");
          const button = make("button", "link", title);
          button.type = "button";
          button.onclick = () => open(id);
          line.append(button, ` ${owner}`);
          list.append(line);
        }
        text.before(list);
        scroll();
      },
    };
  };
  /** Shows another chat. */
  const open = (id: string) => {
    localStorage.setItem(CHAT_KEY, id);
    view++;
    clearTimeout(timer);
    load();
  };

  /** Shows the saved chat, and checks again while an answer is being written or the server is out of reach. */
  async function load(): Promise<void> {
    const mine = view;
    setBusy(true);
    let answering = true;
    try {
      const response = await fetch(address(), { headers: visitorHeader() });
      if (!response.ok) throw new Error("could not load the chat");
      const history = (await response.json()) as ChatHistory;
      if (view !== mine) return;
      messages.replaceChildren();
      add("assistant", GREETING);
      for (const { role, content, lists, chats, proposals, author } of history.messages) {
        const message = add(role, content, author);
        for (const page of lists) message.addList(page);
        if (chats.length) message.addChats(chats);
        for (const proposal of proposals) message.addProposal(proposal);
      }
      answering = history.answering;
    } catch {
      // Tried again below
    }
    if (view !== mine) return;
    if (answering) timer = setTimeout(load, retryMs);
    else setBusy(false);
    onChange(current());
  }

  /** Sends a question and shows the answer as it is written. */
  async function ask(question: string): Promise<void> {
    const mine = view;
    setBusy(true);
    add("user", question);
    try {
      const body = { question, incident, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
      const response = await fetch(address(), { method: "POST", headers: visitorHeader(), body: JSON.stringify(body) });
      if (!response.ok || !response.body) throw new Refused(((await response.json()) as { error: string }).error);
      let message: ReturnType<typeof add> | undefined;
      for await (const piece of readPieces(response.body)) {
        if (view !== mine) return;
        if (!piece.response && !piece.incidents && !piece.chats && !piece.proposal && !piece.error) continue;
        message ??= add("assistant");
        if (piece.incidents) message.addList(piece.incidents);
        else if (piece.proposal) message.addProposal(piece.proposal);
        else if (piece.chats) message.addChats(piece.chats);
        else message.addText(piece.response ?? piece.error ?? "");
      }
    } catch (error) {
      if (view !== mine) return;
      if (!(error instanceof Refused)) return load(); // the backend finishes and saves the answer
      add("assistant", error.message);
    }
    setBusy(false);
    input.focus();
    onChange(current());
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
    open(crypto.randomUUID());
  };
  load();

  return {
    setIncident(id) {
      incident = id;
    },
    open,
    close() {
      view++;
      clearTimeout(timer);
      root.replaceChildren();
    },
  };
}
