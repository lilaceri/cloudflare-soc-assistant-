import { useCallback, useEffect, useRef, useState } from "react";
import { call, type Evidence, type Explanation, type Incident, type IncidentPage, type StreamStatus } from "./api";
import { type ChatPanel, openChat } from "./chat";
import { startOfDay, words } from "./format";
import { IncidentDetail } from "./IncidentDetail";
import { IncidentList } from "./IncidentList";
import { StreamControls } from "./StreamControls";

const REFRESH_MS = 3_000;
const SEVERITIES = ["critical", "high", "medium", "low"];
const STATUSES = ["new", "in_progress", "escalated", "closed"];

/** The page: live incidents and the selected one's details, beside the chat. */
export function App() {
  const [status, setStatus] = useState<StreamStatus>();
  const [page, setPage] = useState<IncidentPage>();
  const [detail, setDetail] = useState<{ incident: Incident; evidence: Evidence[]; explanation?: Explanation }>();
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

  // The chat panel is plain JavaScript, so React only gives it a place
  const chatPlace = useRef<HTMLElement>(null);
  const chat = useRef<ChatPanel>(null);
  const selectRef = useRef<(id: string) => void>(() => undefined);
  useEffect(() => {
    chat.current = openChat(chatPlace.current as HTMLElement, (id) => selectRef.current(id));
    return () => chat.current?.close();
  }, []);
  const openIncident = detail?.incident.id;
  useEffect(() => chat.current?.setIncident(openIncident), [openIncident]);

  /** Runs a stream command, then shows its effect. */
  const act = (path: string, body: object) =>
    call(path, body)
      .then(refresh)
      .catch((problem: Error) => setError(problem.message));
  /** Loads the selected incident. */
  const select = (id: string) =>
    Promise.all([call<Incident>(`/incidents/${id}`), call<Evidence[]>(`/incidents/${id}/evidence`)])
      .then(async ([incident, evidence]) => {
        setDetail({ incident, evidence });
        const explanation = await call<Explanation>(`/incidents/${id}/explanation`, {});
        // Another incident may have been opened in the meantime
        setDetail((now) => (now?.incident === incident ? { ...now, explanation } : now));
      })
      .catch((problem: Error) => setError(problem.message));
  selectRef.current = select;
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
          {detail && <IncidentDetail {...detail} />}
        </section>
        <section className="chat-container" aria-label="Assistant" ref={chatPlace} />
      </main>
    </>
  );
}
