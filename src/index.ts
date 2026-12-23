/** The backend Worker: every request under /api/ arrives here from the UI. */

import type { TextModel } from "./assistant.ts";
import type { Chat } from "./chat.ts";
import { explainIncident } from "./explain.ts";
import { identify } from "./identity.ts";
import { getEvidence, getIncident, listIncidents } from "./queries.ts";
import { SCENARIOS, type Simulator } from "./simulator.ts";
import type { Window } from "./window.ts";

/** Bindings and settings from wrangler.jsonc. */
export interface Env {
  /** The exported model and the recorded traffic. Not public. */
  ASSETS: Fetcher;
  /** Workers AI. */
  AI: Ai;
  /** One object per person and chat. */
  CHAT: DurableObjectNamespace<Chat>;
  WINDOW: DurableObjectNamespace<Window>;
  SIMULATOR: DurableObjectNamespace<Simulator>;
  /** The system of record. */
  DB: D1Database;
  /** `demo`, or `local` during development. */
  ENVIRONMENT: string;
  /** `off` treats everyone as one shared analyst. Anything else requires Cloudflare Access. */
  SIGN_IN: string;
  /** Name of the Cloudflare Access team, as in NAME.cloudflareaccess.com. */
  ACCESS_TEAM: string;
  /** The Access application's audience tag. */
  ACCESS_AUDIENCE: string;
}

const refuse = (error: string) => Response.json({ error }, { status: 400 });

/** Answers requests to read or explain incidents, or returns null if the address is unknown. */
async function incidents(request: Request, env: Env): Promise<Response | null> {
  const { pathname, searchParams } = new URL(request.url);
  const [, explained] = pathname.match(/^\/api\/incidents\/([\w-]+)\/explanation$/) ?? [];
  if (explained && request.method === "POST") {
    const explanation = await explainIncident(env.AI as unknown as TextModel, env.DB, explained);
    return explanation && Response.json(explanation);
  }
  if (request.method !== "GET") return null;
  if (pathname === "/api/incidents") {
    const [from, to] = ["from", "to"].map((name) => (searchParams.has(name) ? Number(searchParams.get(name)) : undefined));
    if (Number.isNaN(from) || Number.isNaN(to)) return refuse("from and to must be times in milliseconds");
    const [severity, status] = ["severity", "status"].map((name) => searchParams.get(name) ?? undefined);
    return Response.json(await listIncidents(env.DB, { from, to, severity, status }));
  }
  const [, id, part] = pathname.match(/^\/api\/incidents\/([\w-]+)(\/evidence)?$/) ?? [];
  if (!id) return null;
  if (part) return Response.json(await getEvidence(env.DB, id));
  const incident = await getIncident(env.DB, id);
  return incident && Response.json(incident);
}

/** Shows or controls the simulated stream, or returns null if the address is unknown. */
async function stream(request: Request, env: Env): Promise<Response | null> {
  const simulator = env.SIMULATOR.get(env.SIMULATOR.idFromName("live"));
  const { pathname } = new URL(request.url);
  if (request.method === "GET" && pathname === "/api/stream") {
    const window = env.WINDOW.get(env.WINDOW.idFromName("live"));
    const [simulatorStatus, windowStatus] = await Promise.all([simulator.status(), window.status()]);
    return Response.json({ simulator: simulatorStatus, window: windowStatus, scenarios: SCENARIOS });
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

/** Reads or continues one chat of the person, or returns null if the address is unknown. */
async function chats(request: Request, env: Env, email: string): Promise<Response | null> {
  const [, id] = new URL(request.url).pathname.match(/^\/api\/chats\/([\w-]{1,64})\/messages$/) ?? [];
  if (!id) return null;
  // The name holds the person, so nobody can reach another person's chat
  const chat = env.CHAT.get(env.CHAT.idFromName(`${email}|${id}`));
  if (request.method === "GET") return Response.json(await chat.history());
  if (request.method !== "POST") return null;
  try {
    const body = await request.json<{ question: string; time_zone: string; incident?: string }>();
    const stream = await chat.ask(body.question, { timeZone: body.time_zone, openIncident: body.incident });
    return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
  } catch (error) {
    return refuse((error as Error).message);
  }
}

/** Finds the part of the API that answers a request. */
function route(request: Request, env: Env, email: string): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith("/api/stream")) return stream(request, env);
  if (pathname.startsWith("/api/chats")) return chats(request, env, email);
  return incidents(request, env);
}

export default {
  /** Routes one request. */
  async fetch(request: Request, env: Env): Promise<Response> {
    const email = await identify(request, env);
    if (!email) return Response.json({ error: "sign in first" }, { status: 401 });
    const { pathname } = new URL(request.url);
    if (pathname === "/api/health") return Response.json({ status: "ok", environment: env.ENVIRONMENT });
    if (pathname === "/api/me") return Response.json({ email });
    return (await route(request, env, email)) ?? Response.json({ error: "not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

export { Chat } from "./chat.ts";
export { Simulator } from "./simulator.ts";
export { Window } from "./window.ts";
