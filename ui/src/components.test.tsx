import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Incident, StreamStatus } from "./api";
import { IncidentDetail } from "./IncidentDetail";
import { IncidentList } from "./IncidentList";
import { StreamControls } from "./StreamControls";

const incident: Incident = {
  id: "INC-1",
  client_ip: "198.18.0.1",
  attack_type: "login_abuse",
  suggested_type: null,
  severity: "high",
  status: "in_progress",
  verdict: null,
  score: 7.123,
  detected_at: 0,
  assignee: null,
  threshold: -0.19,
  model_version: "1.1.0+abc",
  evaluation: { f1: 0.862, precision: 0.88, recall: 0.84 },
  reasons: [{ feature: "failed_logins", value: 9, normal: 0, effect: 3 }],
  explanation: null,
  revision: 1,
  updated_at: 0,
};
const status = (running: boolean, delayed = false): StreamStatus => ({
  simulator: { running, run: "r", clock: 65_000, speed: 1, injected: [] },
  window: { run: "r", clock: 65_000, scored: 60_000, delayed },
  scenarios: ["brute_force"],
});
const list = (page: Parameters<typeof IncidentList>[0]["page"]) =>
  renderToStaticMarkup(<IncidentList page={page} onSelect={() => undefined} />);
const controls = (value: StreamStatus) => renderToStaticMarkup(<StreamControls status={value} onAction={() => undefined} />);

test("the list shows each incident in words", () => {
  const html = list({ total: 1, counts: { high: 1 }, incidents: [incident] });
  for (const text of ["INC-1", "198.18.0.1", "login abuse", "high", "in progress"]) expect(html).toContain(text);
});

test("the list says when it is empty or cut off", () => {
  expect(list({ total: 0, counts: {}, incidents: [] })).toContain("No incidents");
  expect(list({ total: 300, counts: { high: 300 }, incidents: [incident] })).toContain("Showing the newest 1 of 300");
});

test("an incident shows its score, threshold, reasons and metrics, with a warning about the data", () => {
  const html = renderToStaticMarkup(<IncidentDetail incident={incident} evidence={[]} />);
  for (const text of ["7.12", "-0.19", "failed logins", "1.1.0+abc", "0.86", "synthetic"]) expect(html).toContain(text);
});

test("hostile traffic is shown as text and cannot run", () => {
  const evidence = [
    { id: "e", created_at: 0, requests: [{ method: "GET", path: "/", query: "q=<img src=x onerror=alert(1)>", status: 200 }] },
  ];
  const html = renderToStaticMarkup(<IncidentDetail incident={incident} evidence={evidence} />);
  expect(html).toContain("q=&lt;img src=x");
  expect(html).not.toContain("<img");
});

test("attacks can be injected only while the stream runs", () => {
  expect(controls(status(false))).toContain("Start");
  expect(controls(status(false))).not.toContain("Inject");
  for (const text of ["Stop", "Inject", "brute force", "1:05"]) expect(controls(status(true))).toContain(text);
});

test("a detection delay is shown", () => {
  expect(controls(status(true))).not.toContain("Detection delayed");
  expect(controls(status(true, true))).toContain("Detection delayed");
});

test("the details show the explanation, with links to its evidence and the suggested type", () => {
  const evidence = [{ id: "INC-1-5000", created_at: 0, requests: [{ method: "POST", path: "/login", status: 401 }] }];
  const explanation = {
    explanation: "Nine <b>logins</b> failed.",
    suggested_type: "password_spraying",
    cited: ["INC-1-5000"],
    written_by: "llm" as const,
  };
  const html = renderToStaticMarkup(<IncidentDetail incident={incident} evidence={evidence} explanation={explanation} />);
  expect(html).toContain("Nine &lt;b&gt;logins&lt;/b&gt; failed.");
  expect(html).toContain('href="#INC-1-5000"');
  expect(html).toContain('id="INC-1-5000"');
  expect(html).toContain("password spraying");
  expect(html).toContain("Written by Llama");
  const template = renderToStaticMarkup(
    <IncidentDetail
      incident={incident}
      evidence={evidence}
      explanation={{ ...explanation, suggested_type: null, written_by: "template" }}
    />,
  );
  expect(template).not.toContain("Written by Llama");
  expect(renderToStaticMarkup(<IncidentDetail incident={incident} evidence={evidence} />)).toContain("Writing the explanation");
});
