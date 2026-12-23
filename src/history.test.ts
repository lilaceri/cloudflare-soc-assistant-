import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { archiveChat, chatsAbout, listChats, saveMessage, withCurrentStatus } from "./history.ts";
import { visitor } from "./identity.ts";
import type { Env } from "./index.ts";
import { listIncidents } from "./queries.ts";
import type { ChatMessage } from "./shared.ts";
import { addIncident } from "./testing/incidents.ts";

const { DB } = env as unknown as Env;
const [ana, ben] = await Promise.all([visitor("ana"), visitor("ben")]);
const titles = async (words?: string) => (await listChats(DB, ana, words)).map((chat) => chat.title);

beforeEach(async () => {
  const tables = ["chat_incidents", "messages", "chats", "evidence", "incidents"];
  await DB.batch(tables.map((table) => DB.prepare(`DELETE FROM ${table}`)));
});

test("everyone sees every chat, titled with its first question, newest first", async () => {
  await saveMessage(DB, "a", ana, "user", "What happened today?");
  await saveMessage(DB, "b", ben, "user", `Long ${"x".repeat(200)}`);
  await saveMessage(DB, "a", ben, "user", "And yesterday?");
  const chats = await listChats(DB, ana);
  expect(chats).toMatchObject([
    { id: "a", title: "What happened today?", owner: ana.name, mine: true },
    { id: "b", owner: ben.name, mine: false },
  ]);
  expect(chats[1].title.length).toBeLessThanOrEqual(80);
  expect(JSON.stringify(chats)).not.toContain(ben.key);
});

test("search finds chats by the words in any message, and shows the text around them", async () => {
  await saveMessage(DB, "a", ana, "user", "Is this scanner dangerous?");
  await saveMessage(DB, "a", ana, "assistant", "The scanner looks like an authorised scan.");
  await saveMessage(DB, "b", ben, "user", "What about the login attack?");
  expect(await titles("authorised scan")).toEqual(["Is this scanner dangerous?"]);
  expect(await titles("LOGIN")).toEqual(["What about the login attack?"]);
  expect(await titles("login authorised")).toEqual([]);
  expect((await listChats(DB, ana, "authorised"))[0].excerpt).toContain("authorised scan");
});

test.each(['"', "* OR", "a:b", "NEAR(", "' OR 1=1 --", "-"])("search words are never read as commands: %s", async (words) => {
  await saveMessage(DB, "a", ana, "user", "Hello");
  expect(await titles(words)).toEqual([]);
});

test("only the person who started a chat may archive it, and it stays on record", async () => {
  await addIncident(DB, "INC-1");
  await saveMessage(DB, "a", ana, "user", "Why?", ["INC-1"]);
  expect(await archiveChat(DB, "a", ben)).toBe(false);
  expect(await titles()).toEqual(["Why?"]);
  expect(await archiveChat(DB, "a", ana)).toBe(true);
  expect(await titles()).toEqual([]);
  expect(await titles("Why")).toEqual([]);
  expect(await chatsAbout(DB, ana, "INC-1")).toMatchObject([{ id: "a", title: "Why?" }]);
});

test("a chat is linked once to each incident it covered, and never to one that does not exist", async () => {
  await addIncident(DB, "INC-1");
  await saveMessage(DB, "a", ana, "user", "Why?", ["INC-1", "INC-none"]);
  await saveMessage(DB, "a", ana, "assistant", "Because.", ["INC-1"]);
  expect(await chatsAbout(DB, ben, "INC-1")).toHaveLength(1);
  expect(await chatsAbout(DB, ben, "INC-none")).toEqual([]);
});

test("a reopened chat shows each incident's current status", async () => {
  await addIncident(DB, "INC-1");
  const page = await listIncidents(DB, {});
  const message: ChatMessage = {
    role: "assistant",
    content: "One.",
    created_at: 0,
    lists: [page],
    tools: [],
    chats: [],
    proposals: [],
  };
  await DB.prepare("UPDATE incidents SET status = 'closed', verdict = 'benign', severity = 'high'").run();
  const [{ lists }] = await withCurrentStatus(DB, [message]);
  expect(lists[0].incidents).toMatchObject([{ id: "INC-1", status: "closed", verdict: "benign", severity: "high", score: 1 }]);
});
