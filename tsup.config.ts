import { defineConfig } from "tsup";

// ponytail: add subpath entries (postgres, slack, email) here as each adapter lands.
// `testing` imports vitest, an optional peer; tsup leaves peers external.
export default defineConfig({
  entry: { index: "src/index.ts", memory: "src/memory.ts", testing: "src/testing/index.ts" },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "node22",
  splitting: false,
});
