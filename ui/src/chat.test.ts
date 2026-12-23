// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ChatHistory, ChatMessage, IncidentPage, Proposal } from "../../src/shared";
import { type ChatPanel, openChat } from "./chat";

const list: IncidentPage = {
  total: 300,
  counts: { high: 300 },
  incidents: [
    {
      id: "INC-1",
      client_ip: "198.18.0.1",
      attack_type: "login_abuse",
      suggested_type: null,
      severity: "high",
      status: "in_progress",
      verdict: null,
      score: 7,
      detected_at: 0,
    },
  ],
};
/** Returns a saved message. */
const message = (role: ChatMessage["role"], content: string, lists: IncidentPage[] = []): ChatMessage => ({
  role,
  content,
  lists,
  tools: [],
  chats: [],
  proposals: [],
  created_at: 0,
});
/** Returns a streamed reply, cut in the middle of an event. */
function streamed(...events: object[]) {
  const text = [...events.map((e) => JSON.stringify(e)), "[DONE]"].map((data) => `data: ${data}\n\n`).join("");
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, 9));
        controller.enqueue(bytes.slice(9));
        controller.close();
      },
    }),
  );
}

let root: HTMLElement;
let panel: ChatPanel;
let saved: ChatHistory;
let reply: () => Promise<Response>;
const opened = vi.fn();
const changed = vi.fn();
const acted = vi.fn();
const sent = vi.fn();

beforeEach(() => {
  localStorage.clear();
  root = document.createElement("div");
  saved = { messages: [], answering: false };
  reply = async () => streamed({ response: "Hel" }, { response: "lo" }, { neurons: 7 });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(saved);
    sent(url, JSON.parse(String(init.body)), new Headers(init.headers).get("x-visitor"));
    return reply();
  });
});
afterEach(() => {
  panel.close();
  vi.clearAllMocks();
});

const shown = () => [...root.querySelectorAll(".message")].map((m) => m.textContent);
/** Opens the panel and sends a question. */
async function ask(question: string, incident?: string) {
  panel = openChat(root, { onIncident: opened, onChange: changed, onAction: acted }, 5);
  await vi.waitFor(() => expect(root.querySelector("textarea")?.disabled).toBe(false));
  panel.setIncident(incident);
  (root.querySelector("textarea") as HTMLTextAreaElement).value = question;
  (root.querySelector("form") as HTMLFormElement).requestSubmit();
}

test("a question is sent with the time zone and open incident, and the answer appears", async () => {
  await ask("Why?", "INC-7");
  await vi.waitFor(() => expect(shown().slice(-2)).toEqual(["Why?", "Hello"]));
  const [url, body, visitor] = sent.mock.calls[0];
  expect(visitor).toBe(localStorage.getItem("visitor"));
  expect(visitor?.length).toBeGreaterThan(30);
  expect(url).toMatch(/^\/api\/chats\/[\w-]{1,64}\/messages$/);
  expect(body).toEqual({ question: "Why?", incident: "INC-7", time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
});

test("incident lists come from the records, say how many there are, and open incidents", async () => {
  reply = async () => streamed({ incidents: list }, { response: "Start with INC-1." });
  await ask("What happened today?");
  await vi.waitFor(() => expect(root.textContent).toContain("Start with INC-1."));
  for (const text of ["300 incidents", "newest 1", "login abuse", "high", "in progress"])
    expect(root.textContent).toContain(text);
  (root.querySelector(".message button") as HTMLButtonElement).click();
  expect(opened).toHaveBeenCalledWith("INC-1");
});

test("a day without incidents says so", async () => {
  reply = async () => streamed({ incidents: { total: 0, counts: {}, incidents: [] } }, { response: "A quiet day." });
  await ask("What happened today?");
  await vi.waitFor(() => expect(root.textContent).toContain("0 incidents"));
});

test("text is never read as HTML", async () => {
  const attack =
    '<img src=x onerror="alert(1)"><a href="https://evil.example">x</a> ![x](https://evil.example/y) [z](https://evil.example)';
  saved.messages = [message("user", attack)];
  reply = async () => streamed({ response: attack });
  await ask(attack);
  await vi.waitFor(() => expect(shown().filter((text) => text === attack)).toHaveLength(3));
  expect(root.querySelectorAll("img, a")).toHaveLength(0);
});

test("a saved chat is shown again, and an answer that is still being written is fetched when ready", async () => {
  saved = { messages: [message("user", "Hi")], answering: true };
  panel = openChat(root, { onIncident: opened, onChange: changed, onAction: acted }, 5);
  await vi.waitFor(() => expect(shown()).toContain("Hi"));
  expect(root.querySelector("textarea")?.disabled).toBe(true);
  saved = { messages: [message("user", "Hi"), message("assistant", "Hello", [list])], answering: false };
  await vi.waitFor(() => expect(root.textContent).toContain("Hello"));
  expect(root.textContent).toContain("INC-1");
});

test("when the connection drops, the saved answer is shown", async () => {
  reply = async () => {
    saved = { messages: [message("user", "Why?"), message("assistant", "The full answer")], answering: false };
    throw new TypeError("network error");
  };
  await ask("Why?");
  await vi.waitFor(() => expect(root.textContent).toContain("The full answer"));
});

test("a refusal or a failed LLM is explained", async () => {
  reply = async () => streamed({ error: "Today's allowance is used up." });
  await ask("Why?");
  await vi.waitFor(() => expect(root.textContent).toContain("Today's allowance is used up."));
  reply = async () => Response.json({ error: "too long" }, { status: 400 });
  (root.querySelector("textarea") as HTMLTextAreaElement).value = "x";
  (root.querySelector("form") as HTMLFormElement).requestSubmit();
  await vi.waitFor(() => expect(root.textContent).toContain("too long"));
});

test("the chat stays the same after a reload, until a new one is started", async () => {
  await ask("One");
  await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  panel.close();
  await ask("Two");
  await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(root.querySelector("textarea")?.disabled).toBe(false));
  (root.querySelector(".new-chat") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(shown()).not.toContain("Two"));
  panel.close();
  await ask("Three");
  await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(3));
  const [one, two, three] = sent.mock.calls.map(([url]) => url);
  expect(one).toBe(two);
  expect(three).not.toBe(one);
});

test("visitors are told that chats are public", () => {
  panel = openChat(root, { onIncident: opened, onChange: changed, onAction: acted }, 5);
  expect(root.textContent).toContain("Everyone can read and continue every chat");
});

test("each question shows who asked it", async () => {
  saved.messages = [{ ...message("user", "Hi"), author: "Analyst 4F2A" }];
  panel = openChat(root, { onIncident: opened, onChange: changed, onAction: acted }, 5);
  await vi.waitFor(() => expect(root.querySelector(".user-message .author")?.textContent).toBe("Analyst 4F2A"));
});

test("another chat can be opened, and an unfinished answer does not appear in it", async () => {
  let finish: (response: Response) => void = () => undefined;
  reply = () => new Promise((resolve) => (finish = resolve));
  await ask("Slow?");
  await vi.waitFor(() => expect(sent).toHaveBeenCalled());
  saved.messages = [message("user", "Other chat")];
  panel.open("chat-2");
  await vi.waitFor(() => expect(shown()).toContain("Other chat"));
  finish(streamed({ response: "Late answer" }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(root.textContent).not.toContain("Late answer");
  expect(localStorage.getItem("chat")).toBe("chat-2");
});

test("chats found by the assistant can be opened, and the list hears about new messages", async () => {
  const found = { id: "chat-9", title: "Old scan", owner: "Analyst 0001", updated_at: 0, mine: false };
  reply = async () => streamed({ chats: [found] }, { response: "We saw it before." });
  await ask("Seen before?");
  await vi.waitFor(() => expect(root.textContent).toContain("We saw it before."));
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());
  ([...root.querySelectorAll(".message button")].find((b) => b.textContent === "Old scan") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(localStorage.getItem("chat")).toBe("chat-9"));
});

const proposal: Proposal = {
  id: "p-1",
  incident: "INC-1",
  action: "close",
  value: "benign",
  from: "new",
  to: "closed as benign",
  reason: "Known scanner",
  revision: 3,
  evidence: ["INC-1-5000"],
};
/** Finds a button in the panel by its text. */
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement;

test("a drafted change shows as a card, and is sent only when confirmed, with the edited reason", async () => {
  reply = async () => streamed({ proposal }, { response: "Please confirm." });
  await ask("Close it");
  await vi.waitFor(() => expect(root.textContent).toContain("Please confirm."));
  for (const text of ["INC-1", "new", "closed as benign", "INC-1-5000"])
    expect(root.querySelector(".proposal")?.textContent).toContain(text);
  expect(sent).toHaveBeenCalledTimes(1);
  const reason = root.querySelector(".proposal textarea") as HTMLTextAreaElement;
  expect(reason.value).toBe("Known scanner");
  reason.value = "Our own scanner";
  reply = async () => Response.json({});
  button("Confirm").click();
  await vi.waitFor(() => expect(root.querySelector(".proposal")?.textContent).toContain("Confirmed"));
  const [url, body] = sent.mock.calls[1];
  expect(url).toBe("/api/incidents/INC-1/actions");
  expect(body).toEqual({ action: "close", value: "benign", reason: "Our own scanner", revision: 3, proposal: "p-1" });
  expect(acted).toHaveBeenCalledWith("INC-1");
  expect(button("Confirm")).toBeUndefined();
});

test("a rejected change is only logged", async () => {
  reply = async () => streamed({ proposal });
  await ask("Close it");
  await vi.waitFor(() => expect(button("Reject")).toBeDefined());
  reply = async () => Response.json({});
  button("Reject").click();
  await vi.waitFor(() => expect(root.querySelector(".proposal")?.textContent).toContain("Rejected"));
  expect(sent.mock.calls[1].slice(0, 2)).toEqual(["/api/incidents/INC-1/reject", { proposal: "p-1" }]);
});

test("a refused change says why, and a decided one cannot be decided again", async () => {
  saved.messages = [{ ...message("assistant", "Card"), proposals: [proposal, { ...proposal, id: "p-2", outcome: "confirmed" }] }];
  reply = async () => Response.json({ error: "the incident has changed" }, { status: 409 });
  panel = openChat(root, { onIncident: opened, onChange: changed, onAction: acted }, 5);
  await vi.waitFor(() => expect(root.querySelectorAll(".proposal")).toHaveLength(2));
  expect([...root.querySelectorAll("button")].filter((b) => b.textContent === "Confirm")).toHaveLength(1);
  button("Confirm").click();
  await vi.waitFor(() => expect(root.textContent).toContain("the incident has changed"));
  expect(acted).not.toHaveBeenCalled();
});
