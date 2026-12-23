import type { TimelineEntry } from "./api";
import { words } from "./format";

/** The result of checking a history for changes. */
export interface Integrity {
  intact: boolean;
  broken_at: number | null;
}

/** Tells one event in words. */
function describe({ event, detail }: TimelineEntry): string {
  const { text, from, to, reason, severity, drafted_by } = detail as Record<string, string | undefined>;
  const score = `score ${Number(detail.score).toFixed(2)}, severity ${severity}`;
  const change = `${from ? `${from} to ` : ""}${to}${reason ? `. Reason: ${reason}` : ""}`;
  switch (event) {
    case "detected":
      return `found the incident: ${score}`;
    case "score_raised":
      return `raised the score: ${score}`;
    case "evidence_viewed":
      return "viewed the evidence";
    case "question":
      return `asked: ${text}`;
    case "answer":
      return `answered: ${text}`;
    case "proposed":
      return `proposed: ${change}`;
    case "proposal_rejected":
      return "rejected the proposal";
    default:
      return `${words(event)}: ${change}${drafted_by ? ` (drafted by ${drafted_by})` : ""}`;
  }
}

/** An incident's history, oldest first, and a check that nothing in it was altered. */
export function Timeline({
  entries,
  integrity,
  onCheck,
}: {
  entries: TimelineEntry[];
  integrity?: Integrity;
  onCheck: () => void;
}) {
  return (
    <>
      <h3>History</h3>
      <ol className="timeline">
        {entries.map((entry, i) => (
          <li key={i}>
            <small>{new Date(entry.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "medium" })}</small>{" "}
            <strong>{entry.actor}</strong> {describe(entry)}
          </li>
        ))}
      </ol>
      <p>
        <small>You see your own questions, but not those of other visitors.</small>
      </p>
      <button type="button" onClick={onCheck}>
        Check for changes
      </button>
      {integrity && (
        <p role="status">
          {integrity.intact
            ? "No entry has been altered. Entries removed from the very end cannot be detected."
            : `The history was altered at entry ${integrity.broken_at}.`}
        </p>
      )}
    </>
  );
}
