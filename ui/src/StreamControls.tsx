import { useState } from "react";
import type { StreamStatus } from "./api";
import { minutes, words } from "./format";

/** Buttons that start, stop, speed up and add attacks to the simulated traffic. */
export function StreamControls({ status, onAction }: { status: StreamStatus; onAction: (path: string, body: object) => void }) {
  const [scenario, setScenario] = useState(status.scenarios[0]);
  const { running, clock, speed } = status.simulator;
  if (!running) {
    return (
      <div className="controls">
        <button type="button" onClick={() => onAction("/stream/start", { speed: 1 })}>
          Start traffic
        </button>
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
      {status.window.delayed && <strong role="alert">Detection delayed</strong>}
    </div>
  );
}
