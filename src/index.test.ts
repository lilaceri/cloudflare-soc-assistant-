import { env as bindings, SELF } from "cloudflare:test";
import { expect, test } from "vitest";
import { SHARED_ANALYST } from "./identity.ts";
import backend, { type Env } from "./index.ts";

test("while sign-in is on, a visitor who has not signed in is refused everywhere", async () => {
  const env = { ...(bindings as unknown as Env), SIGN_IN: "access", ACCESS_TEAM: "team", ACCESS_AUDIENCE: "ui" };
  for (const path of ["/api/health", "/api/me", "/api/unknown"]) {
    expect((await backend.fetch(new Request(`https://api.example${path}`), env)).status).toBe(401);
  }
});

test("the health check names the environment", async () => {
  expect(await (await SELF.fetch("https://api.example/api/health")).json()).toEqual({ status: "ok", environment: "demo" });
});

test("people can see who they are", async () => {
  expect(await (await SELF.fetch("https://api.example/api/me")).json()).toEqual({ email: SHARED_ANALYST });
});

test("an unknown address is refused", async () => {
  expect((await SELF.fetch("https://api.example/api/unknown")).status).toBe(404);
});
