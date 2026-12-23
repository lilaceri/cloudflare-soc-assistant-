import type { Evidence, Incident } from "./api";
import { words } from "./format";

/** One incident's reasons, model results and saved requests. */
export function IncidentDetail({ incident, evidence }: { incident: Incident; evidence: Evidence[] }) {
  const { evaluation } = incident;
  const metrics = (["precision", "recall", "f1"] as const).filter((name) => name in evaluation);
  return (
    <section className="detail">
      <h2>{`${incident.id}: ${words(incident.attack_type)}`}</h2>
      <p>{`Model score ${incident.score.toFixed(2)}. It alerts above ${incident.threshold.toFixed(2)}.`}</p>
      <h3>Why it was flagged</h3>
      <ul>
        {incident.reasons.map(({ feature, value, normal }) => (
          <li key={feature}>{`${words(feature)}: ${value} (normally ${normal})`}</li>
        ))}
      </ul>
      <h3>Traffic</h3>
      <pre>
        {evidence
          .flatMap((entry) => entry.requests)
          .map(({ method, path, query, status }) => `${status} ${method} ${path}${query ? `?${query}` : ""}`)
          .join("\n")}
      </pre>
      <p>
        <small>
          {`Model ${incident.model_version}: ${metrics.map((name) => `${name} ${evaluation[name].toFixed(2)}`).join(", ")}. `}
          Measured on synthetic data, so expect worse on real traffic.
        </small>
      </p>
    </section>
  );
}
