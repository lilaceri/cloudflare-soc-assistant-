/** The backend Worker: every request under /api/ arrives here from the UI. */

import { identify } from "./identity.ts";
import { getEvidence, getIncident, listIncidents } from "./queries.ts";
import { SCENARIOS, type Simulator } from "./simulator.ts";
import type { Window } from "./window.ts";

/** Bindings and settings from wrangler.jsonc. */
export interface Env {
  /** The exported model and the recorded traffic. Not public. */
  ASSETS: Fetcher;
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

/** Answers requests to read incidents, or returns null if the address is unknown. */
async function incidents(request: Request, env: Env): Promise<Response | null> {
  const { pathname, searchParams } = new URL(request.url);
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

export default {
  /** Routes one request. */
  async fetch(request: Request, env: Env): Promise<Response> {
    const email = await identify(request, env);
    if (!email) return Response.json({ error: "sign in first" }, { status: 401 });
    const { pathname } = new URL(request.url);
    if (pathname === "/api/health") return Response.json({ status: "ok", environment: env.ENVIRONMENT });
    if (pathname === "/api/me") return Response.json({ email });
    const reply = pathname.startsWith("/api/stream") ? await stream(request, env) : await incidents(request, env);
    return reply ?? Response.json({ error: "not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

export { Simulator } from "./simulator.ts";
export { Window } from "./window.ts";
