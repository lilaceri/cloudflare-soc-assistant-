import { type ReactNode, useEffect, useRef } from "react";
import type { ChatSummary, Evidence, Explanation, Incident } from "./api";
import { words } from "./format";

/** One incident's explanation, reasons, model results and saved requests. The explanation arrives last. */
export function IncidentDetail({
  incident,
  evidence,
  explanation,
  chats,
  onChat,
  children,
}: {
  incident: Incident;
  evidence: Evidence[];
  explanation?: Explanation;
  chats: ChatSummary[];
  onChat: (id: string) => void;
  /** The buttons for changing the incident. */
  children?: ReactNode;
}) {
  const { evaluation } = incident;
  const metrics = (["precision", "recall", "f1"] as const).filter((name) => name in evaluation);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.scrollIntoView({ block: "nearest" }), [incident.id]);
  return (
    <section className="detail">
      <h2 ref={heading}>{`${incident.id}: ${words(incident.attack_type)}`}</h2>
      <p>
        {[
          `Severity ${incident.severity}`,
          words(incident.status),
          incident.verdict ? `verdict ${words(incident.verdict)}` : "no verdict yet",
          incident.assignee ? `assigned to ${incident.assignee}` : "not assigned",
        ].join(", ")}
      </p>
      {children}
      <p>{`Model score ${incident.score.toFixed(2)}. It alerts above ${incident.threshold.toFixed(2)}.`}</p>
      <h3>Why it was flagged</h3>
      {!explanation && <p>Writing the explanation...</p>}
      {explanation && (
        <>
          <p>{explanation.explanation}</p>
          {explanation.suggested_type && <p>{`Possible attack type: ${words(explanation.suggested_type)}. Please check it.`}</p>}
          <p>
            <small>
              {explanation.written_by === "llm" && "Written by Llama. "}
              Evidence:
              {explanation.cited.map((id) => (
                <span key={id}>
                  {" "}
                  <a href={`#${id}`}>{id}</a>
                </span>
              ))}
            </small>
          </p>
        </>
      )}
      <ul>
        {incident.reasons.map(({ feature, value, normal }) => (
          <li key={feature}>{`${words(feature)}: ${value} (normally ${normal})`}</li>
        ))}
      </ul>
      {chats.length > 0 && (
        <>
          <h3>Chats about this incident</h3>
          <ul>
            {chats.map(({ id, title, owner }) => (
              <li key={id}>
                <button type="button" className="link" onClick={() => onChat(id)}>
                  {title}
                </button>{" "}
                <small>{owner}</small>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Traffic</h3>
      {evidence.map(({ id, requests }) => (
        <div key={id} id={id}>
          <small>{id}</small>
          <pre>
            {requests
              .map(({ method, path, query, status }) => `${status} ${method} ${path}${query ? `?${query}` : ""}`)
              .join("\n")}
          </pre>
        </div>
      ))}
      <p>
        <small>
          {`Model ${incident.model_version}: ${metrics.map((name) => `${name} ${evaluation[name].toFixed(2)}`).join(", ")}. `}
          Measured on synthetic data, so expect worse on real traffic.
        </small>
      </p>
    </section>
  );
}
