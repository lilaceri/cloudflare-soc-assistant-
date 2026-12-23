import { useCallback, useEffect, useRef, useState } from "react";
import {
  type ActionRequest,
  type ChatSummary,
  call,
  type Evidence,
  type Explanation,
  type Incident,
  type IncidentPage,
  type StreamStatus,
  type TimelineEntry,
} from "./api";
import { ChatList } from "./ChatList";
import { type ChatPanel, openChat } from "./chat";
import { startOfDay, words } from "./format";
import { IncidentActions } from "./IncidentActions";
import { IncidentDetail } from "./IncidentDetail";
import { IncidentList } from "./IncidentList";
import { Reset } from "./Reset";
import { StreamControls } from "./StreamControls";
import { type Integrity, Timeline } from "./Timeline";

const REFRESH_MS = 3_000;
const SEVERITIES = ["critical", "high", "medium", "low"];
const STATUSES = ["new", "in_progress", "escalated", "closed"];

/** The page: live incidents and the selected one's details, beside the chat. */
export function App() {
  const [status, setStatus] = useState<StreamStatus>();
  const [page, setPage] = useState<IncidentPage>();
  const [detail, setDetail] = useState<{
    incident: Incident;
    evidence: Evidence[];
    explanation?: Explanation;
    chats: ChatSummary[];
    timeline: TimelineEntry[];
    integrity?: Integrity;
  }>();
  const [filter, setFilter] = useState({ day: "today", severity: "", status: "" });
  const [error, setError] = useState("");
  const [connection, setConnection] = useState(""); // apart from other errors, which must not vanish at the next refresh
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [search, setSearch] = useState("");
  const [openChatId, setOpenChatId] = useState<string>();
  const [chatChanges, setChatChanges] = useState(0);

  const refresh = useCallback(async () => {
    const query = new URLSearchParams();
    if (filter.day === "today") query.set("from", String(startOfDay(new Date())));
    if (filter.severity) query.set("severity", filter.severity);
    if (filter.status) query.set("status", filter.status);
    try {
      const [stream, incidents] = await Promise.all([call<StreamStatus>("/stream"), call<IncidentPage>(`/incidents?${query}`)]);
      setStatus(stream);
      setPage(incidents);
      setConnection("");
    } catch (problem) {
      setConnection((problem as Error).message);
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
  const updateRef = useRef<(id: string) => void>(() => undefined);
  useEffect(() => {
    chat.current = openChat(chatPlace.current as HTMLElement, {
      onIncident: (id) => selectRef.current(id),
      onAction: (id) => updateRef.current(id),
      onChange(id) {
        setOpenChatId(id);
        setChatChanges((n) => n + 1);
      },
    });
    return () => chat.current?.close();
  }, []);
  const openIncident = detail?.incident.id;
  useEffect(() => chat.current?.setIncident(openIncident), [openIncident]);

  // Also runs when chatChanges goes up, to get a fresh list
  useEffect(() => {
    // Waits for a pause in typing
    const timer = setTimeout(
      () =>
        call<ChatSummary[]>(`/chats?${new URLSearchParams({ search })}`)
          .then(setChats)
          .catch((problem: Error) => setError(problem.message)),
      search ? 300 : 0,
    );
    return () => clearTimeout(timer);
  }, [search, chatChanges]);

  /** Runs a command, then shows its effect. */
  const act = (path: string, body: object) => {
    setError("");
    return call(path, body)
      .then(refresh)
      .catch((problem: Error) => setError(problem.message));
  };
  /** Loads the selected incident. */
  const select = async (id: string) => {
    setError("");
    try {
      const [incident, evidence, chats] = await Promise.all([
        call<Incident>(`/incidents/${id}`),
        call<Evidence[]>(`/incidents/${id}/evidence`),
        call<ChatSummary[]>(`/incidents/${id}/chats`),
      ]);
      const timeline = await call<TimelineEntry[]>(`/incidents/${id}/timeline`); // includes this view of the evidence
      setDetail({ incident, evidence, chats, timeline });
      const explanation = await call<Explanation>(`/incidents/${id}/explanation`, {});
      // Another incident may have been opened in the meantime
      setDetail((now) => (now?.incident.id === id ? { ...now, explanation } : now));
    } catch (problem) {
      setError((problem as Error).message);
    }
  };
  /** Shows the open incident as it is now, after a change. */
  const update = async (id: string) => {
    refresh();
    const [incident, timeline] = await Promise.all([
      call<Incident>(`/incidents/${id}`),
      call<TimelineEntry[]>(`/incidents/${id}/timeline`),
    ]);
    setDetail((now) => (now?.incident.id === id ? { ...now, incident, timeline, integrity: undefined } : now));
  };
  selectRef.current = select;
  updateRef.current = (id) => update(id).catch((problem: Error) => setError(problem.message));
  /** Makes a change to the open incident. */
  const change = async (request: Pick<ActionRequest, "action" | "value" | "reason">) => {
    if (!detail) return;
    const { id, revision } = detail.incident;
    await act(`/incidents/${id}/actions`, { ...request, revision });
    updateRef.current(id); // also after a refusal, which may mean that the incident changed
  };
  /** Checks the open incident's history. */
  const check = async (id: string) => {
    const integrity = await call<Integrity>(`/incidents/${id}/integrity`);
    setDetail((now) => (now?.incident.id === id ? { ...now, integrity } : now));
  };
  /** Hides one of the visitor's own chats. */
  const archive = (id: string) =>
    call(`/chats/${id}/archive`, {})
      .then(() => setChatChanges((n) => n + 1))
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
      {(connection || error) && <p role="alert">{connection || error}</p>}
      <main>
        <ChatList
          chats={chats}
          search={search}
          current={openChatId}
          onSearch={setSearch}
          onOpen={(id) => chat.current?.open(id)}
          onArchive={archive}
        />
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
          {detail && (
            <IncidentDetail {...detail} onChat={(id) => chat.current?.open(id)}>
              <IncidentActions
                key={detail.incident.id}
                status={detail.incident.status}
                verdict={detail.incident.verdict}
                onAction={change}
              />
            </IncidentDetail>
          )}
          {detail && (
            <Timeline
              entries={detail.timeline}
              integrity={detail.integrity}
              onCheck={() => check(detail.incident.id).catch((problem: Error) => setError(problem.message))}
            />
          )}
        </section>
        <section className="chat-container" aria-label="Assistant" ref={chatPlace} />
      </main>
      <Reset onReset={(password) => call("/reset", { password }).then(() => location.reload())} />
    </>
  );
}
