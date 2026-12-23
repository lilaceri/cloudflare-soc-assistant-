import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";
import { writeTestAssets } from "./src/testing/assets.ts";

export default defineConfig({
  test: {
    projects: [
      {
        // The backend runs in the same runtime as on Cloudflare
        plugins: [
          cloudflareTest(async () => ({
            remoteBindings: false, // tests never reach the real LLM, and need no sign-in
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: {
              bindings: { MIGRATIONS: await readD1Migrations("./migrations") },
              assets: { directory: await writeTestAssets(), binding: "ASSETS" },
            },
          })),
        ],
        test: {
          name: "backend",
          include: ["src/**/*.test.ts", "data/demo/*.test.ts"],
          setupFiles: ["./src/testing/database.ts"],
        },
      },
      { oxc: { jsx: { runtime: "automatic" } }, test: { name: "ui", include: ["ui/**/*.test.{ts,tsx}"] } },
    ],
  },
});
