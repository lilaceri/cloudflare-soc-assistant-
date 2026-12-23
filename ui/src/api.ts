/** Talks to the backend. */
import type { Evidence, Incident, IncidentSummary, SimulatorStatus, WindowStatus } from "../../src/shared";

export type { Evidence, Incident, IncidentSummary };

/** The reply of GET /api/incidents. */
export interface IncidentPage {
  total: number;
  incidents: IncidentSummary[];
}

/** The reply of GET /api/stream. */
export interface StreamStatus {
  simulator: SimulatorStatus;
  window: WindowStatus;
  scenarios: string[];
}

/** Sends a request and returns the reply. Throws the backend's own message if it refuses. */
export async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api${path}`, body && { method: "POST", body: JSON.stringify(body) });
  const reply = await response.json();
  if (!response.ok) throw new Error((reply as { error: string }).error);
  return reply as T;
}
