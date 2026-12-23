/** Bindings from ui/wrangler.jsonc. */
interface Env {
  /** The backend Worker, reachable only through this binding. */
  API: Fetcher;
}

/** Passes every /api/ request to the backend unchanged. */
export const onRequest: PagesFunction<Env> = ({ request, env }) => env.API.fetch(request);
