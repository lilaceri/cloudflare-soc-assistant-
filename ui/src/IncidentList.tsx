import type { IncidentPage } from "./api";
import { words } from "./format";

/** The list of incidents, newest first. */
export function IncidentList({
  page,
  selected,
  onSelect,
}: {
  page: IncidentPage;
  selected?: string;
  onSelect: (id: string) => void;
}) {
  const { total, incidents } = page;
  if (!total) return <p>No incidents match.</p>;
  return (
    <>
      {total > incidents.length && <p>{`Showing the newest ${incidents.length} of ${total}.`}</p>}
      <div className="incident-list">
        <table>
          <thead>
            <tr>
              {["Time", "Incident", "Client", "Attack", "Severity", "Status"].map((name) => (
                <th key={name}>{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {incidents.map((incident) => (
              <tr key={incident.id} aria-selected={incident.id === selected}>
                <td>{new Date(incident.detected_at).toLocaleString([], { dateStyle: "short", timeStyle: "medium" })}</td>
                <td>
                  <button type="button" className="link" onClick={() => onSelect(incident.id)}>
                    {incident.id}
                  </button>
                </td>
                <td>{incident.client_ip}</td>
                <td>
                  {words(incident.attack_type)}
                  {incident.suggested_type && <small>{` possibly ${words(incident.suggested_type)}`}</small>}
                </td>
                <td>
                  <span className={`severity ${incident.severity}`}>{incident.severity}</span>
                </td>
                <td>{words(incident.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
