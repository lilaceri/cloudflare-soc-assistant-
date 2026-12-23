import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        // The backend runs in the same runtime as on Cloudflare
        plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
        test: { name: "backend", include: ["src/**/*.test.ts"] },
      },
      { oxc: { jsx: { runtime: "automatic" } }, test: { name: "ui", include: ["ui/**/*.test.{ts,tsx}"] } },
    ],
  },
});
