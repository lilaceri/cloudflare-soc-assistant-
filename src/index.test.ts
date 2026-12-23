import { SELF } from "cloudflare:test";
import { expect, test } from "vitest";
import { LOCAL_USER } from "./identity.ts";
import backend from "./index.ts";

/** Sends a request as the made-up analyst of the local environment. */
const send = (path: string) =>
  backend.fetch(new Request(`https://api.example${path}`), { ENVIRONMENT: "local", ACCESS_TEAM: "", ACCESS_AUDIENCE: "" });

test("a visitor who has not signed in is refused everywhere", async () => {
  for (const path of ["/api/health", "/api/me", "/api/unknown"]) {
    expect((await SELF.fetch(`https://api.example${path}`)).status).toBe(401);
  }
});

test("the health check names the environment", async () => {
  expect(await (await send("/api/health")).json()).toEqual({ status: "ok", environment: "local" });
});

test("a signed-in person can see who they are", async () => {
  expect(await (await send("/api/me")).json()).toEqual({ email: LOCAL_USER });
});

test("an unknown address is refused", async () => {
  expect((await send("/api/unknown")).status).toBe(404);
});
