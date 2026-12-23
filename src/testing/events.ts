/** Builders for test traffic. */
import type { SentEvent } from "../ingest.ts";

/** Returns a plain successful request with some fields changed. */
export const makeEvent = (offset_ms = 0, changes: Partial<SentEvent> = {}): SentEvent => ({
  event_id: `e${offset_ms}`,
  offset_ms,
  client_ip: "198.18.0.1",
  method: "GET",
  host: "shop.example",
  path: "/",
  status: 200,
  user_agent: "Browser",
  ...changes,
});

/** Returns failed logins from one client, 100 ms apart. */
export const failedLogins = (count: number, start = 0, client_ip = "198.18.0.1"): SentEvent[] =>
  Array.from({ length: count }, (_, i) => makeEvent(start + i * 100, { client_ip, path: "/login", method: "POST", status: 401 }));
