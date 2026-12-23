/** The backend Worker: every request under /api/ arrives here from the UI. */

import { getTimeline, Refusal, rejectProposal, takeAction } from "./actions.ts";
import { neuronsLeft } from "./allowance.ts";
import { addToLog, findTampering } from "./audit.ts";
import type { Chat } from "./chat.ts";
import { isOwner } from "./demo.ts";
import { explainIncident } from "./explain.ts";
import { connect, type GraphLogin } from "./graph.ts";
import { archiveChat, chatsAbout, listChats, withCurrentStatus } from "./history.ts";
import { identify, type Person } from "./identity.ts";
import { languageModel } from "./llm.ts";
import { preparePack } from "./pack.ts";
import { getEvidence, getIncident, listIncidents } from "./queries.ts";
import type { ActionRequest } from "./shared.ts";
import { SCENARIOS, type Simulator } from "./simulator.ts";
import { type SyncRequest, startSync } from "./sync.ts";
import type { Window } from "./window.ts";

/** Bindings and settings from wrangler.jsonc. */
export interface Env extends GraphLogin {
  /** Copies changes to the graph. */
  GRAPH_SYNC: Workflow<SyncRequest>;
  /** The exported model and the recorded traffic. Not public. */
  ASSETS: Fetcher;
  /** Workers AI. */
  AI: Ai;
  /** One object per chat. */
  CHAT: DurableObjectNamespace<Chat>;
  WINDOW: DurableObjectNamespace<Window>;
  SIMULATOR: DurableObjectNamespace<Simulator>;
  /** The owner's password for a reset, stored as a secret. */
  RESET_PASSWORD?: string;
  /** The system of record. */
  DB: D1Database;
  /** `demo`, or `local` during development. */
  ENVIRONMENT: string;
  /** `llama`, or `recorded` to use recorded replies during development. */
  LLM: string;
  /** `off` lets everyone in, with a name for each browser. Anything else requires Cloudflare Access. */
  SIGN_IN: string;
  /** Name of the Cloudflare Access team, as in NAME.cloudflareaccess.com. */
  ACCESS_TEAM: string;
  /** The Access application's audience tag. */
  ACCESS_AUDIENCE: string;
}

const refuse = (error: string) => Response.json({ error }, { status: 400 });

/** Answers requests to read, explain or change incidents, or returns null if the address is unknown. */
async function incidents(request: Request, env: Env, context: ExecutionContext, person: Person): Promise<Response | null> {
  const { pathname, searchParams } = new URL(request.url);
  const [, explained] = pathname.match(/^\/api\/incidents\/([\w-]+)\/explanation$/) ?? [];
  if (explained && request.method === "POST") {
    const explanation = await explainIncident(languageModel(env), env.DB, explained);
    if (explanation?.written_by === "llm") context.waitUntil(startSync(env, [explained])); // it may name the attack
    return explanation && Response.json(explanation);
  }
  const [, changed, change] = pathname.match(/^\/api\/incidents\/([\w-]+)\/(actions|reject)$/) ?? [];
  if (changed && request.method === "POST") {
    try {
      const body = await request.json<ActionRequest & { proposal: string }>();
      if (change === "actions") {
        const incident = await takeAction(env.DB, changed, person, body);
        context.waitUntil(startSync(env, [changed]));
        return Response.json(incident);
      }
      await rejectProposal(env.DB, changed, person, body.proposal);
      return Response.json({ rejected: true });
    } catch (error) {
      if (error instanceof Refusal) return Response.json({ error: error.message }, { status: error.status });
      if (error instanceof SyntaxError) return refuse("the request is not valid JSON");
      throw error;
    }
  }
  if (request.method !== "GET") return null;
  if (pathname === "/api/incidents") {
    const [from, to] = ["from", "to"].map((name) => (searchParams.has(name) ? Number(searchParams.get(name)) : undefined));
    if (Number.isNaN(from) || Number.isNaN(to)) return refuse("from and to must be times in milliseconds");
    const [severity, status] = ["severity", "status"].map((name) => searchParams.get(name) ?? undefined);
    return Response.json(await listIncidents(env.DB, { from, to, severity, status }));
  }
  const [, id, part] = pathname.match(/^\/api\/incidents\/([\w-]+)\/?(evidence|chats|timeline|integrity)?$/) ?? [];
  if (!id) return null;
  if (part === "timeline") return Response.json(await getTimeline(env.DB, id, person));
  if (part === "integrity") {
    const broken_at = await findTampering(env.DB, id);
    return Response.json({ intact: broken_at === null, broken_at });
  }
  if (part === "chats") return Response.json(await chatsAbout(env.DB, person, id));
  if (part) {
    const evidence = await getEvidence(env.DB, id);
    const detail = { evidence: evidence.map((item) => item.id) };
    if (evidence.length) await addToLog(env.DB, { subject: id, event: "evidence_viewed", actor: person.name, detail });
    return Response.json(evidence);
  }
  const incident = await getIncident(env.DB, id);
  // Ready before the analyst asks the first question
  const preparing = preparePack(env.DB, connect(env), id).catch((error) => console.error("pack not prepared:", error));
  context.waitUntil(preparing);
  return incident && Response.json(incident);
}

/** Shows or controls the simulated stream, or returns null if the address is unknown. */
async function stream(request: Request, env: Env): Promise<Response | null> {
  const simulator = env.SIMULATOR.get(env.SIMULATOR.idFromName("live"));
  const { pathname } = new URL(request.url);
  if (request.method === "GET" && pathname === "/api/stream") {
    const window = env.WINDOW.get(env.WINDOW.idFromName("live"));
    const [simulatorStatus, windowStatus, neurons_left] = await Promise.all([
      simulator.status(),
      window.status(),
      neuronsLeft(env.DB),
    ]);
    return Response.json({ simulator: simulatorStatus, window: windowStatus, scenarios: SCENARIOS, neurons_left });
  }
  if (request.method !== "POST") return null;
  try {
    const { speed, scenario } = await request.json<{ speed: number; scenario: string }>();
    switch (pathname) {
      case "/api/stream/start":
        return Response.json(await simulator.start(speed));
      case "/api/stream/speed":
        return Response.json(await simulator.setSpeed(speed));
      case "/api/stream/inject":
        return Response.json(await simulator.inject(scenario));
      case "/api/stream/stop":
        return Response.json(await simulator.stop());
      default:
        return null;
    }
  } catch (error) {
    return refuse((error as Error).message);
  }
}

/** Lists, reads, continues or archives chats, or returns null if the address is unknown. */
async function chats(request: Request, env: Env, person: Person): Promise<Response | null> {
  const { pathname, searchParams } = new URL(request.url);
  const reading = request.method === "GET";
  if (pathname === "/api/chats" && reading) {
    return Response.json(await listChats(env.DB, person, searchParams.get("search") ?? undefined));
  }
  const [, id, part] = pathname.match(/^\/api\/chats\/([\w-]{1,64})\/(messages|archive)$/) ?? [];
  if (!id) return null;
  if (part === "archive") {
    if (reading) return null;
    if (await archiveChat(env.DB, id, person)) return Response.json({ archived: true });
    return Response.json({ error: "only the person who started a chat can archive it" }, { status: 403 });
  }
  const chat = env.CHAT.get(env.CHAT.idFromName(id));
  if (reading) {
    const history = await chat.history();
    return Response.json({ ...history, messages: await withCurrentStatus(env.DB, history.messages) });
  }
  try {
    const body = await request.json<{ question: string; time_zone: string; incident?: string }>();
    const situation = { timeZone: body.time_zone, openIncident: body.incident, chat: id, person };
    const stream = await chat.ask(body.question, situation);
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
  } catch (error) {
    return refuse((error as Error).message);
  }
}

/** Sets the demo back to its starting state, if the owner's password is right. */
async function reset(request: Request, env: Env): Promise<Response> {
  const { password } = await request.json<{ password: unknown }>().catch(() => ({ password: undefined }));
  if (env.ENVIRONMENT !== "demo" || !(await isOwner(password, env.RESET_PASSWORD))) {
    return Response.json({ error: "wrong password" }, { status: 403 });
  }
  await env.SIMULATOR.get(env.SIMULATOR.idFromName("live")).resetDemo();
  if (env.NEO4J_URI) await env.GRAPH_SYNC.create({ params: { rebuild: true } });
  return Response.json({ reset: true });
}

/** Finds the part of the API that answers a request. */
function route(request: Request, env: Env, context: ExecutionContext, person: Person): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/reset" && request.method === "POST") return reset(request, env);
  if (pathname.startsWith("/api/stream")) return stream(request, env);
  if (pathname.startsWith("/api/chats")) return chats(request, env, person);
  return incidents(request, env, context, person);
}

export default {
  /** Routes one request. */
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const person = await identify(request, env);
    if (!person) return Response.json({ error: "sign in first" }, { status: 401 });
    const { pathname } = new URL(request.url);
    if (pathname === "/api/health") return Response.json({ status: "ok", environment: env.ENVIRONMENT });
    if (pathname === "/api/me") return Response.json({ name: person.name });
    return (await route(request, env, context, person)) ?? Response.json({ error: "not found" }, { status: 404 });
  },

  /** Checks the graph every night. */
  async scheduled(_: ScheduledController, env: Env): Promise<void> {
    if (env.NEO4J_URI) await env.GRAPH_SYNC.create({ params: {} });
  },
} satisfies ExportedHandler<Env>;

export { Chat } from "./chat.ts";
export { Simulator } from "./simulator.ts";
export { GraphSync } from "./sync.ts";
export { Window } from "./window.ts";
