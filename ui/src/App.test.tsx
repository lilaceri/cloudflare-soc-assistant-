import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "./App";

test("the page shows the product name", () => {
  expect(renderToStaticMarkup(<App />)).toContain("<h1>SOC Analyst Assistant</h1>");
});
