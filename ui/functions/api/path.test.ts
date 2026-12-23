import { expect, test } from "vitest";
import { onRequest } from "./[[path]]";

test("a request reaches the backend unchanged, and its reply comes back", async () => {
  const sent: Request[] = [];
  const API = {
    fetch: async (request: Request) => {
      sent.push(request);
      return new Response("reply", { status: 418 });
    },
  };
  const request = new Request("https://ui.example/api/health?a=1", { method: "POST", body: "text" });
  const response = await onRequest({ request, env: { API } } as unknown as Parameters<typeof onRequest>[0]);
  expect(sent).toEqual([request]);
  expect([response.status, await response.text()]).toEqual([418, "reply"]);
});
