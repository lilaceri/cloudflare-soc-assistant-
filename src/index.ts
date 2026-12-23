/** The backend Worker: every request under /api/ arrives here from the UI. */

/** Bindings and settings from wrangler.jsonc. */
export interface Env {
  /** `demo`, or `local` during development. */
  ENVIRONMENT: string;
}

export default {
  /** Routes one request. */
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === "/api/health") {
      return Response.json({ status: "ok", environment: env.ENVIRONMENT });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
