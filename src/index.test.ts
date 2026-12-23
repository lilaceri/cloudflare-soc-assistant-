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

const api = (path: string, init?: RequestInit) => SELF.fetch(`https://api.example/api${path}`, init);
const post = (path: string, body: object) => api(path, { method: "POST", body: JSON.stringify(body) });

test("the incident list and single incidents can be read", async () => {
  expect(await (await api("/incidents?severity=low&from=5")).json()).toEqual({ total: 0, counts: {}, incidents: [] });
  expect((await api("/incidents?from=yesterday")).status).toBe(400);
  expect((await api("/incidents/INC-1")).status).toBe(404);
  expect((await api("/incidents", { method: "POST" })).status).toBe(404);
});

test("the stream can be started, sped up, mixed with an attack and stopped", async () => {
  expect(await (await api("/stream")).json()).toMatchObject({ simulator: { running: false }, window: { delayed: false } });
  expect(await (await post("/stream/start", { speed: 1 })).json()).toMatchObject({ running: true, speed: 1 });
  expect(await (await post("/stream/speed", { speed: 5 })).json()).toMatchObject({ speed: 5 });
  expect(await (await post("/stream/inject", { scenario: "brute_force" })).json()).toMatchObject({ injected: ["brute_force"] });
  expect(await (await post("/stream/stop", {})).json()).toMatchObject({ running: false });
});

test("a refused request says why", async () => {
  const response = await post("/stream/start", { speed: 99 });
  expect([response.status, await response.json()]).toEqual([400, { error: "speed must be from 1 to 10" }]);
  expect((await post("/stream/unknown", {})).status).toBe(404);
  expect((await api("/stream/start", { method: "POST", body: "not json" })).status).toBe(400);
});
