/** Checks and cleans traffic before anything is stored. */
import { type PayloadStats, payloadStats, type TrafficEvent } from "./features.ts";

/** A traffic event as sent, described in docs/dataset-spec.md. Fields not listed here are dropped. */
export interface SentEvent extends TrafficEvent {
  event_id: string;
  host: string;
  country?: string;
  asn?: number;
  referer?: string;
  content_type?: string;
  req_bytes?: number;
  resp_bytes?: number;
  duration_ms?: number;
}

/** A cleaned event. Its payload was measured before secrets were removed, so scores are not affected. */
export type StoredEvent = SentEvent & { payload: PayloadStats };

const MAX_EVENTS = 5_000;
const MAX_TEXT = 8_192; // longer than any URL a web server normally accepts
const REQUIRED = {
  event_id: "string",
  offset_ms: "number",
  client_ip: "string",
  method: "string",
  host: "string",
  path: "string",
  status: "number",
  user_agent: "string",
} as const;
const OPTIONAL = {
  country: "string",
  asn: "number",
  query: "string",
  referer: "string",
  content_type: "string",
  req_bytes: "number",
  body_excerpt: "string",
  resp_bytes: "number",
  duration_ms: "number",
  user_ref: "string",
} as const;
const SECRET = /pass(word|wd|code)?|pwd|token|secret|api_?key|auth(orization)?|session(_?id)?|cookie|otp|pin/i;

/** Whether a parameter name, as sent, means that its value is a secret. */
function isSecret(name: string): boolean {
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {} // not valid encoding, so judge it as sent
  return decoded.split(/[^a-z0-9_]+/i).some((word) => new RegExp(`^(\\w+_)?(${SECRET.source})$`, "i").test(word));
}

/** Replaces the values of secret parameters in a query, form body, URL or JSON text. */
function removeSecrets(text: string): string {
  return text
    .replace(/(^|[?&;])([^=&?;]+)=([^&]*)/g, (all, start, name) => (isSecret(name) ? `${start}${name}=[removed]` : all))
    .replace(/"([^"]+)"(\s*:\s*)"(?:[^"\\]|\\.)*"?/g, (all, name, colon) =>
      isSecret(name) ? `"${name}"${colon}"[removed]"` : all,
    );
}

/** Throws the error for a refused batch. */
function refuse(problem: string): never {
  throw new Error(`invalid batch: ${problem}`);
}

/**
 * Validates a batch, measures its payloads and removes secrets.
 *
 * @throws Error naming the first problem. Nothing from an invalid batch may be stored.
 */
export function cleanBatch(batch: unknown): StoredEvent[] {
  if (!Array.isArray(batch)) refuse("expected a list of events");
  if (batch.length > MAX_EVENTS) refuse(`more than ${MAX_EVENTS} events`);
  let previous = Number.NEGATIVE_INFINITY;
  return batch.map((sent, i) => {
    if (typeof sent !== "object" || sent === null) refuse(`event ${i} is not an object`);
    const event: Record<string, unknown> = {};
    for (const [field, type] of Object.entries({ ...REQUIRED, ...OPTIONAL })) {
      const value = sent[field];
      if (value === undefined && field in OPTIONAL) continue;
      if (typeof value !== type || Number.isNaN(value)) refuse(`event ${i} has no valid ${field}`);
      if (typeof value === "string" && value.length > MAX_TEXT) refuse(`event ${i} has an oversized ${field}`);
      event[field] = value;
    }
    const cleaned = event as unknown as StoredEvent;
    if (cleaned.offset_ms < previous) refuse(`event ${i} is out of order`);
    previous = cleaned.offset_ms;
    cleaned.payload = payloadStats(cleaned);
    for (const field of ["query", "body_excerpt", "referer"] as const) {
      if (cleaned[field]) cleaned[field] = removeSecrets(cleaned[field]);
    }
    return cleaned;
  });
}
