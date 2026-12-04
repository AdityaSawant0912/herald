import { defineConfig } from "tsup";

// ponytail: add subpath entries (email) here as each adapter lands.
// `testing` imports vitest, an optional peer; tsup leaves peers external.
export default defineConfig({
  entry: { index: "src/index.ts", memory: "src/memory.ts", testing: "src/testing/index.ts", postgres: "src/postgres.ts", slack: "src/slack.ts" },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "node22",
  splitting: true, // shared chunks: one HeraldError class across entry points (instanceof works)
});
