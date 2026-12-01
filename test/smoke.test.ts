import { expect, it } from "vitest";
import { version } from "../src/index.js";

it("exports a version", () => {
  expect(version).toBe("0.0.0");
});
