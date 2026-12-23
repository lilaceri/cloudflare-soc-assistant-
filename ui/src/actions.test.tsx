// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { IncidentActions } from "./IncidentActions";
import { Timeline } from "./Timeline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let place: HTMLElement;
let root: Root;
const onAction = vi.fn();

beforeEach(() => {
  place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
});
afterEach(() => {
  act(() => root.unmount());
  place.remove();
  vi.clearAllMocks();
});

/** Shows the actions for an incident. */
const show = (status: string, verdict: string | null = null) =>
  act(() => root.render(<IncidentActions status={status} verdict={verdict} onAction={onAction} />));
const buttons = () => [...place.querySelectorAll("button")].map((b) => b.textContent);
/** Presses a button. */
const press = (text: string) => act(() => [...place.querySelectorAll("button")].find((b) => b.textContent === text)?.click());
/** Types a reason, as React expects it. */
const type = (text: string) =>
  act(() => {
    const field = place.querySelector("textarea") as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

test("each state offers the actions that are possible", () => {
  show("new");
  expect(buttons()).toEqual(["Assign to me", "Set verdict", "Change severity", "Add note", "Escalate", "Close"]);
  show("escalated");
  expect(buttons()).not.toContain("Escalate");
  show("closed");
  expect(buttons()).toEqual(["Add note", "Reopen"]);
});

test("an action needs a reason before it can be saved", () => {
  show("new");
  press("Escalate");
  expect((place.querySelector("[type=submit]") as HTMLButtonElement).disabled).toBe(true);
  type("Needs the database team");
  press("Save");
  expect(onAction).toHaveBeenCalledWith({ action: "escalate", value: undefined, reason: "Needs the database team" });
  expect(place.querySelector("textarea")).toBeNull();
});

test("closing asks for a verdict, starting with the current one", () => {
  show("in_progress", "benign");
  press("Close");
  type("Done");
  press("Save");
  expect(onAction).toHaveBeenCalledWith({ action: "close", value: "benign", reason: "Done" });
});

test("the timeline tells each event in words, with who and when", () => {
  const at = Date.parse("2026-12-23T12:00:00Z");
  const entry = (event: string, actor: string, detail: Record<string, unknown>) => ({ event, actor, detail, created_at: at });
  const entries = [
    entry("detected", "Detector", { score: 7.126, severity: "high" }),
    entry("evidence_viewed", "Analyst 4F2A", { evidence: ["INC-1-1"] }),
    entry("question", "Analyst 4F2A", { text: "Why <b>this</b>?" }),
    entry("proposed", "Llama", { from: "new", to: "closed as benign" }),
    entry("close", "Analyst 4F2A", { from: "new", to: "closed as benign", reason: "Our scanner", drafted_by: "Llama" }),
  ];
  const html = renderToStaticMarkup(<Timeline entries={entries} onCheck={() => undefined} />);
  for (const text of [
    "score 7.13",
    "viewed the evidence",
    "Why &lt;b&gt;this&lt;/b&gt;?",
    "new to closed as benign",
    "Our scanner",
    "drafted by Llama",
    "2026",
  ])
    expect(html).toContain(text);
  expect(html.indexOf("Detector")).toBeLessThan(html.indexOf("viewed the evidence"));
});

test("the integrity check says whether the history was altered", () => {
  const html = (integrity?: { intact: boolean; broken_at: number | null }) =>
    renderToStaticMarkup(<Timeline entries={[]} integrity={integrity} onCheck={() => undefined} />);
  expect(html()).toContain("Check for changes");
  expect(html({ intact: true, broken_at: null })).toContain("No entry has been altered");
  expect(html({ intact: false, broken_at: 3 })).toContain("altered at entry 3");
});
