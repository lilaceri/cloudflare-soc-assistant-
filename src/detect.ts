/** Turns traffic into alerts: scores each client's window, then explains, groups and rates what the model flagged. */
import { buildWindows, FEATURES, type TrafficEvent } from "./features.ts";
import { type Model, score } from "./score.ts";

/** A broad kind of attack. */
export type AttackGroup = "login_abuse" | "suspicious_input" | "scanning" | "high_volume";
export type Severity = "low" | "medium" | "high" | "critical";

/** One feature that raised the score, in natural units. */
export interface Reason {
  feature: string;
  value: number;
  normal: number;
  /** How much the score would fall if this feature were normal. */
  effect: number;
}

/** One client's window that the model flagged. */
export interface Alert {
  client_ip: string;
  end: number;
  score: number;
  group: AttackGroup;
  reasons: Reason[];
  /** Positions of the window's events in the input. */
  members: number[];
}

type Feature = (typeof FEATURES)[number];

const GROUPS: Record<Exclude<AttackGroup, "login_abuse">, Feature[]> = {
  suspicious_input: ["value_length", "value_entropy", "value_specials", "value_encoded"],
  scanning: ["errors", "error_ratio", "denied_or_missing", "server_errors", "distinct_paths"],
  high_volume: ["requests", "burst_10s", "top_path_repeats", "posts", "user_agents", "gap_variation"],
};
/** Failed logins that mean login abuse. The model counts them as errors too, so its reasons cannot tell. */
const FAILED_LOGINS = 3;
const START: Record<AttackGroup, Severity> = {
  suspicious_input: "high",
  login_abuse: "medium",
  high_volume: "medium",
  scanning: "low",
};
/** From least to most severe. */
export const SEVERITIES: Severity[] = ["low", "medium", "high", "critical"];
const RAISE_FROM = 12;

/** Turns a feature back into a count, or rounds it if it is a ratio or entropy. */
function natural(feature: Feature, value: number): number {
  const isCount = !["error_ratio", "gap_variation", "value_entropy"].includes(feature);
  return isCount ? Math.round(Math.expm1(value)) : Math.round(value * 100) / 100;
}

/** Returns the three features that raised a row's score most, and the group of attack they point to. */
export function explain(model: Model, row: number[]): { group: AttackGroup; reasons: Reason[] } {
  const full = score(model, row);
  /** Returns how much the score falls when some features are set to normal. */
  const effect = (features: readonly Feature[]) =>
    full -
    score(
      model,
      row.map((value, i) => (features.includes(FEATURES[i]) ? model.normal[i] : value)),
    );
  const reasons = FEATURES.map((feature, i) => ({
    feature,
    value: natural(feature, row[i]),
    normal: natural(feature, model.normal[i]),
    effect: Math.round(effect([feature]) * 100) / 100,
  }))
    .filter((reason) => reason.effect > 0)
    .sort((a, b) => b.effect - a.effect)
    .slice(0, 3);
  if (natural("failed_logins", row[FEATURES.indexOf("failed_logins")]) >= FAILED_LOGINS) return { group: "login_abuse", reasons };
  const groups = Object.entries(GROUPS).map(([group, features]) => ({ group: group as AttackGroup, effect: effect(features) }));
  return { group: groups.reduce((a, b) => (b.effect > a.effect ? b : a)).group, reasons };
}

/** Returns the severity set by the owner's rules: a starting level per group, raised once for a very high score. */
export function severityOf(group: AttackGroup, score: number): Severity {
  return SEVERITIES[SEVERITIES.indexOf(START[group]) + (score >= RAISE_FROM ? 1 : 0)];
}

/** Returns an alert for every flagged window that ends after `after` and no later than `until`. */
export function findAlerts(model: Model, events: TrafficEvent[], after: number, until: number): Alert[] {
  return buildWindows(events)
    .filter(({ end }) => end > after && end <= until)
    .map((window) => ({ ...window, score: score(model, window.features) }))
    .filter((window) => window.score > model.threshold)
    .map(({ members, end, features, score }) => {
      return { client_ip: events[members[0]].client_ip, end, score, members, ...explain(model, features) };
    });
}
