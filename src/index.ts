/** The backend Worker: every request under /api/ arrives here from the UI. */

import { identify } from "./identity.ts";
import type { Simulator } from "./simulator.ts";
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

export default {
  /** Routes one request. */
  async fetch(request: Request, env: Env): Promise<Response> {
    const email = await identify(request, env);
    if (!email) return Response.json({ error: "sign in first" }, { status: 401 });
    const { pathname } = new URL(request.url);
    if (pathname === "/api/health") return Response.json({ status: "ok", environment: env.ENVIRONMENT });
    if (pathname === "/api/me") return Response.json({ email });
    return Response.json({ error: "not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;

export { Simulator } from "./simulator.ts";
export { Window } from "./window.ts";
