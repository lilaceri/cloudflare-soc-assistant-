import { useState } from "react";
import { VERDICTS } from "../../src/shared";
import type { ActionRequest } from "./api";
import { words } from "./format";

type Action = ActionRequest["action"];

const LABELS: Record<Action, string> = {
  assign: "Assign to me",
  verdict: "Set verdict",
  severity: "Change severity",
  note: "Add note",
  escalate: "Escalate",
  close: "Close",
  reopen: "Reopen",
};
const VALUES: Partial<Record<Action, readonly string[]>> = {
  verdict: VERDICTS,
  close: VERDICTS,
  severity: ["low", "medium", "high", "critical"],
};

/** Buttons for everything that an analyst can do to an incident. */
export function IncidentActions({
  status,
  verdict,
  onAction,
}: {
  status: string;
  verdict: string | null;
  onAction: (change: Pick<ActionRequest, "action" | "value" | "reason">) => void;
}) {
  const [action, setAction] = useState<Action>();
  const [value, setValue] = useState<string>();
  const [reason, setReason] = useState("");
  const offered = (Object.keys(LABELS) as Action[]).filter((name) => {
    if (status === "closed") return name === "reopen" || name === "note";
    return name !== "reopen" && !(name === "escalate" && status === "escalated");
  });
  const values = action && VALUES[action];
  /** Opens the form for an action. */
  const choose = (name: Action) => {
    setAction(name);
    setValue((name === "close" && verdict) || VALUES[name]?.[0]);
    setReason("");
  };
  return (
    <div className="actions">
      <div className="controls">
        {offered.map((name) => (
          <button key={name} type="button" aria-pressed={name === action} onClick={() => choose(name)}>
            {LABELS[name]}
          </button>
        ))}
      </div>
      {action && offered.includes(action) && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onAction({ action, value, reason });
            setAction(undefined);
          }}
        >
          {values && (
            <select
              aria-label={action === "severity" ? "Severity" : "Verdict"}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            >
              {values.map((name) => (
                <option key={name} value={name}>
                  {words(name)}
                </option>
              ))}
            </select>
          )}
          <textarea
            aria-label={action === "note" ? "Note" : "Reason"}
            placeholder={action === "note" ? "Your note. Everyone can read it." : "Why? Everyone can read it."}
            maxLength={1_000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <button type="submit" disabled={!reason.trim()}>
            Save
          </button>
        </form>
      )}
    </div>
  );
}
