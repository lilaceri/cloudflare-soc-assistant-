/** Talks to the backend. */
import type {
  ActionRequest,
  ChatSummary,
  Evidence,
  Explanation,
  Incident,
  IncidentPage,
  IncidentSummary,
  SimulatorStatus,
  TimelineEntry,
  WindowStatus,
} from "../../src/shared";

export type { ActionRequest, ChatSummary, Evidence, Explanation, Incident, IncidentPage, IncidentSummary, TimelineEntry };

/** The reply of GET /api/stream. */
export interface StreamStatus {
  simulator: SimulatorStatus;
  window: WindowStatus;
  scenarios: string[];
  /** An estimate of today's free LLM allowance that is left. */
  neurons_left: number;
}

/** Returns this browser's random ID, from which the backend makes the visitor's name. */
export function visitorHeader(): Record<string, string> {
  const id = localStorage.getItem("visitor") ?? crypto.randomUUID();
  localStorage.setItem("visitor", id);
  return { "x-visitor": id };
}

/** Sends a request and returns the reply. Throws the backend's own message if it refuses. */
export async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api${path}`, {
    headers: visitorHeader(),
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  const reply = await response.json();
  if (!response.ok) throw new Error((reply as { error: string }).error);
  return reply as T;
}
