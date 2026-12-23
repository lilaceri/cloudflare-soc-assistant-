import { SELF } from "cloudflare:test";
import { expect, test } from "vitest";

test("the health check names the environment", async () => {
  const response = await SELF.fetch("https://api.example/api/health");
  expect(await response.json()).toEqual({ status: "ok", environment: "demo" });
});

test("an unknown address is refused", async () => {
  const response = await SELF.fetch("https://api.example/api/unknown");
  expect(response.status).toBe(404);
});
