import { defineConfig } from "tsup";

// ponytail: add subpath entries (postgres, slack, email) here as each adapter lands
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "node22",
  splitting: false,
});
