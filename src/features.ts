/** Turns one client's recent events into numbers for the detector. Used for both training and live scoring. */

/** The fields of a traffic event that the detector uses. */
export interface TrafficEvent {
  offset_ms: number;
  client_ip: string;
  method: string;
  path: string;
  status: number;
  user_agent: string;
  user_ref?: string;
  query?: string;
  body_excerpt?: string;
  /** The payload's measurements, if taken before secrets were removed. */
  payload?: PayloadStats;
}

/** Length, entropy, special characters and percent signs of a parameter value. */
export type PayloadStats = [number, number, number, number];

/** One client's window at the end of a scoring round. */
export interface FeatureWindow {
  /** When the window ends, in milliseconds from the start of the traffic. */
  end: number;
  /** Positions of the window's events in the input. */
  members: number[];
  features: number[];
}

/** Feature names, in the order the model expects. */
export const FEATURES = [
  "requests",
  "burst_10s",
  "errors",
  "error_ratio",
  "failed_logins",
  "denied_or_missing",
  "server_errors",
  "distinct_paths",
  "top_path_repeats",
  "posts",
  "accounts",
  "user_agents",
  "gap_variation",
  "value_length",
  "value_entropy",
  "value_specials",
  "value_encoded",
] as const;

/** Counts how often each text occurs. */
function countEach(items: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
}

/** Returns the largest value in each position. */
function largest(stats: PayloadStats[]): PayloadStats {
  return stats.reduce((a, b) => a.map((value, i) => Math.max(value, b[i])) as PayloadStats);
}

/** Returns the spread of the gaps between requests relative to their mean: 0 is perfectly regular. */
function gapVariation(times: number[]): number {
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  const mean = (times[times.length - 1] - times[0]) / gaps.length;
  if (gaps.length < 3 || mean === 0) return 1; // too few gaps to judge, so treat as ordinary irregular traffic
  return Math.sqrt(gaps.reduce((sum, gap) => sum + (gap - mean) ** 2, 0) / gaps.length) / mean;
}

/** Describes one parameter value as sent, possibly percent-encoded. */
export function valueStats(text: string): PayloadStats {
  const decoded = text
    .replaceAll("+", " ")
    .replace(/(?:%[0-9a-f]{2})+/gi, (run) =>
      new TextDecoder("utf-8", { ignoreBOM: true }).decode(Uint8Array.from(run.slice(1).split("%"), (hex) => parseInt(hex, 16))),
    );
  const characters = [...decoded];
  let entropy = 0;
  for (const n of countEach(characters).values()) entropy -= (n / characters.length) * Math.log2(n / characters.length);
  return [characters.length, entropy, characters.filter((c) => !/[\p{L}\p{N}\s]/u.test(c)).length, text.split("%").length - 1];
}

/** Returns the largest of each value statistic across an event's query and body, or zeros without a payload. */
export function payloadStats(event: TrafficEvent): PayloadStats {
  const stats = [event.query, event.body_excerpt]
    .flatMap((part) => (part ? part.split("&") : []))
    .map((pair) => valueStats(pair.slice(pair.indexOf("=") + 1))); // without "=", this keeps the whole text
  return largest([[0, 0, 0, 0], ...stats]);
}

/**
 * Summarises one client's window as the numbers named in FEATURES.
 *
 * @param events The client's events in time order; must not be empty.
 * @param payloads The payloadStats of each event, in the same order.
 */
export function windowFeatures(events: TrafficEvent[], payloads: PayloadStats[]): number[] {
  const count = (wanted: (e: TrafficEvent) => boolean) => events.filter(wanted).length;
  const times = events.map((e) => e.offset_ms);
  const paths = countEach(events.map((e) => e.path));
  const errors = count((e) => e.status >= 400);
  let burst = 0;
  for (let first = 0, last = 0; last < times.length; last++) {
    while (times[last] - times[first] >= 10_000) first++;
    burst = Math.max(burst, last - first + 1);
  }
  const [length, entropy, specials, encoded] = largest(payloads);
  return [
    Math.log1p(events.length),
    Math.log1p(burst),
    Math.log1p(errors),
    errors / (events.length + 2), // adding 2 stops one failed request from looking like a 100% error rate
    Math.log1p(count((e) => e.status === 401)),
    Math.log1p(count((e) => e.status === 403 || e.status === 404)),
    Math.log1p(count((e) => e.status >= 500)),
    Math.log1p(paths.size),
    Math.log1p(Math.max(...paths.values())),
    Math.log1p(count((e) => e.method === "POST")),
    Math.log1p(new Set(events.flatMap((e) => e.user_ref ?? [])).size),
    Math.log1p(new Set(events.map((e) => e.user_agent)).size),
    gapVariation(times),
    Math.log1p(length),
    entropy,
    Math.log1p(specials),
    Math.log1p(encoded),
  ];
}

/**
 * Builds the windows of every client from recorded traffic.
 *
 * A client is scored at the end of each hop in which it sent something.
 *
 * @param events All events in time order.
 */
export function buildWindows(events: TrafficEvent[], windowMs = 60_000, hopMs = 5_000): FeatureWindow[] {
  const byClient = new Map<string, number[]>();
  events.forEach((e, i) => {
    const positions = byClient.get(e.client_ip);
    if (positions) positions.push(i);
    else byClient.set(e.client_ip, [i]);
  });
  const payloads = events.map((event) => event.payload ?? payloadStats(event));
  const windows: FeatureWindow[] = [];
  for (const positions of byClient.values()) {
    const ends = new Set(positions.map((i) => (Math.floor(events[i].offset_ms / hopMs) + 1) * hopMs));
    for (const end of ends) {
      const members = positions.filter((i) => events[i].offset_ms >= end - windowMs && events[i].offset_ms < end);
      windows.push({
        end,
        members,
        features: windowFeatures(
          members.map((i) => events[i]),
          members.map((i) => payloads[i]),
        ),
      });
    }
  }
  return windows;
}
