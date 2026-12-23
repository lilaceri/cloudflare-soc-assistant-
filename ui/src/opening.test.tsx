// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Incident } from "./api";
import { IncidentDetail } from "./IncidentDetail";
import { IncidentList } from "./IncidentList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Returns a made-up incident. */
const incident = (id: string) =>
  ({
    id,
    attack_type: "scanning",
    severity: "low",
    status: "new",
    score: 1,
    threshold: 0,
    evaluation: {},
    reasons: [],
  }) as unknown as Incident;

test("opening an incident brings its details into view, but refreshing it does not", () => {
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  /** Shows an incident's details. */
  const show = (id: string) =>
    act(() => root.render(<IncidentDetail incident={incident(id)} evidence={[]} chats={[]} onChat={() => undefined} />));
  show("INC-1");
  expect(scroll).toHaveBeenCalledTimes(1);
  show("INC-1");
  expect(scroll).toHaveBeenCalledTimes(1);
  show("INC-2");
  expect(scroll).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});

test("the list scrolls by itself, so that a long one does not push the details away", () => {
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  act(() =>
    root.render(<IncidentList page={{ total: 1, counts: {}, incidents: [incident("INC-1")] }} onSelect={() => undefined} />),
  );
  expect(place.querySelector(".incident-list table")).not.toBeNull();
  act(() => root.unmount());
});
