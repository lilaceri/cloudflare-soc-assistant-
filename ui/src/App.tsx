import { useCallback, useEffect, useState } from "react";
import { call, type Evidence, type Incident, type IncidentPage, type StreamStatus } from "./api";
import { startOfDay, words } from "./format";
import { IncidentDetail } from "./IncidentDetail";
import { IncidentList } from "./IncidentList";
import { StreamControls } from "./StreamControls";

const REFRESH_MS = 3_000;
const SEVERITIES = ["critical", "high", "medium", "low"];
const STATUSES = ["new", "in_progress", "escalated", "closed"];

/** The page: live incidents, and the selected one's details. */
export function App() {
  const [status, setStatus] = useState<StreamStatus>();
  const [page, setPage] = useState<IncidentPage>();
  const [detail, setDetail] = useState<{ incident: Incident; evidence: Evidence[] }>();
  const [filter, setFilter] = useState({ day: "today", severity: "", status: "" });
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const query = new URLSearchParams();
    if (filter.day === "today") query.set("from", String(startOfDay(new Date())));
    if (filter.severity) query.set("severity", filter.severity);
    if (filter.status) query.set("status", filter.status);
    try {
      const [stream, incidents] = await Promise.all([call<StreamStatus>("/stream"), call<IncidentPage>(`/incidents?${query}`)]);
      setStatus(stream);
      setPage(incidents);
      setError("");
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, [filter]);

  useEffect(() => {
    refresh();
    // Only while the page is visible, to save free requests
    const timer = setInterval(() => document.hidden || refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  /** Runs a stream command, then shows its effect. */
  const act = (path: string, body: object) =>
    call(path, body)
      .then(refresh)
      .catch((problem: Error) => setError(problem.message));
  /** Loads the selected incident. */
  const select = (id: string) =>
    Promise.all([call<Incident>(`/incidents/${id}`), call<Evidence[]>(`/incidents/${id}/evidence`)])
      .then(([incident, evidence]) => setDetail({ incident, evidence }))
      .catch((problem: Error) => setError(problem.message));
  /** Returns a menu that sets one part of the filter. */
  const menu = (name: "severity" | "status", values: string[]) => (
    <select aria-label={name} value={filter[name]} onChange={(event) => setFilter({ ...filter, [name]: event.target.value })}>
      <option value="">{`Any ${name}`}</option>
      {values.map((value) => (
        <option key={value} value={value}>
          {words(value)}
        </option>
      ))}
    </select>
  );

  return (
    <>
      <header>
        <h1>SOC Analyst Assistant</h1>
        {status && <StreamControls status={status} onAction={act} />}
      </header>
      {error && <p role="alert">{error}</p>}
      <main>
        <section>
          <div className="controls">
            <select aria-label="day" value={filter.day} onChange={(event) => setFilter({ ...filter, day: event.target.value })}>
              <option value="today">Today</option>
              <option value="all">All days</option>
            </select>
            {menu("severity", SEVERITIES)}
            {menu("status", STATUSES)}
          </div>
          {page && <IncidentList page={page} selected={detail?.incident.id} onSelect={select} />}
          {detail && <IncidentDetail incident={detail.incident} evidence={detail.evidence} />}
        </section>
      </main>
    </>
  );
}
