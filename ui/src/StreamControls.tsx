import { useState } from "react";
import type { StreamStatus } from "./api";
import { minutes, words } from "./format";

/** Buttons that start, stop, speed up and add attacks to the simulated traffic. */
export function StreamControls({ status, onAction }: { status: StreamStatus; onAction: (path: string, body: object) => void }) {
  const [scenario, setScenario] = useState(status.scenarios[0]);
  const { running, clock, speed } = status.simulator;
  const allowance = <small>{allowanceText(status.neurons_left)}</small>;
  if (!running) {
    return (
      <div className="controls">
        <button type="button" onClick={() => onAction("/stream/start", { speed: 1 })}>
          Start traffic
        </button>
        {allowance}
      </div>
    );
  }
  return (
    <div className="controls">
      <button type="button" onClick={() => onAction("/stream/stop", {})}>
        Stop
      </button>
      <label>
        Speed{" "}
        <select value={speed} onChange={(event) => onAction("/stream/speed", { speed: Number(event.target.value) })}>
          {[1, 2, 5, 10].map((value) => (
            <option key={value} value={value}>{`${value}x`}</option>
          ))}
        </select>
      </label>
      <select aria-label="Attack to inject" value={scenario} onChange={(event) => setScenario(event.target.value)}>
        {status.scenarios.map((name) => (
          <option key={name} value={name}>
            {words(name)}
          </option>
        ))}
      </select>
      <button type="button" onClick={() => onAction("/stream/inject", { scenario })}>
        Inject
      </button>
      <span>{`Playing ${minutes(clock)}`}</span>
      {allowance}
      {status.window.delayed && <strong role="alert">Detection delayed</strong>}
    </div>
  );
}

const FREE_NEURONS = 10_000;

/** Says how much of today's free LLM allowance is left. */
function allowanceText(left: number): string {
  if (left <= 0)
    return "Llama's free allowance is used up. It comes back soon after 00:00 UTC. Incidents and evidence still work.";
  const percent = Math.floor((left / FREE_NEURONS) * 100);
  return `Llama allowance left today: ${percent ? `about ${percent}%` : "under 1%"}`;
}
