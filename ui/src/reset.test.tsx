// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Reset } from "./Reset";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let place: HTMLElement;
let root: Root;
const onReset = vi.fn<(password: string) => Promise<unknown>>();

beforeEach(() => {
  place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
  act(() => root.render(<Reset onReset={onReset} />));
});
afterEach(() => {
  act(() => root.unmount());
  place.remove();
  vi.clearAllMocks();
});

/** Opens the form, fills in a password and sends it. */
async function send(password: string): Promise<void> {
  const field = place.querySelector("input") as HTMLInputElement;
  field.value = password;
  await act(
    async () => void place.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}

test("the form warns, hides the password and sends it", async () => {
  onReset.mockResolvedValue({});
  expect(place.textContent).toContain("deletes");
  expect(place.querySelector("input")?.type).toBe("password");
  await send("secret");
  expect(onReset).toHaveBeenCalledWith("secret");
});

test("a refusal is shown", async () => {
  onReset.mockRejectedValue(new Error("wrong password"));
  await send("x");
  expect(place.querySelector("[role=alert]")?.textContent).toBe("wrong password");
});
