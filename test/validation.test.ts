import { expect, it } from "vitest";
import { HeraldError, createHerald, defineEvent } from "../src/index.js";
import type { EventDef } from "../src/index.js";
import { fakeStore, textChannel } from "./helpers.js";

const channels = { slack: textChannel };
const ok = defineEvent<{ n: string }>()({
  channels: ["slack"],
  templates: { slack: (p) => ({ text: p.n }) },
});

// Runtime validation guards JS callers and casts; build bad configs by loosening types.
const make = (over: Record<string, unknown>) =>
  () => createHerald({ store: fakeStore, channels, events: { ok }, ...over } as never);

const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof HeraldError ? e.code : "other";
  }
  return "none";
};

it("accepts a valid config", () => {
  expect(code(make({}))).toBe("none");
});

it("rejects no events", () => {
  expect(code(make({ events: {} }))).toBe("invalid_config");
});

it("missing template is its own error code", () => {
  const def = { channels: ["slack"], templates: {} } as unknown as EventDef;
  expect(code(make({ events: { bad: def } }))).toBe("missing_template");
});

it("template for a channel outside the allowed set is invalid", () => {
  const def = { channels: ["slack"], templates: { slack: () => ({}), extra: () => ({}) } };
  expect(code(make({ events: { bad: def } }))).toBe("invalid_config");
});

it("allowed channel must be registered", () => {
  const def = { channels: ["email"], templates: { email: () => ({}) } };
  expect(code(make({ events: { bad: def } }))).toBe("invalid_config");
});

it("channel must implement send and classifyError", () => {
  expect(code(make({ channels: { slack: { name: "slack" } } }))).toBe("invalid_config");
});

it("store must implement the full contract", () => {
  expect(code(make({ store: {} }))).toBe("invalid_config");
  // a 0.1-era store missing the CRM methods is rejected up front
  const { cancel: _cancel, ...old } = fakeStore;
  expect(code(make({ store: old }))).toBe("invalid_config");
});

it("notify rejects unknown events and disallowed channels", async () => {
  const h = createHerald({ store: fakeStore, channels, events: { ok } });
  await expect(
    (h.notify as (...a: unknown[]) => Promise<string>)("nope", {}, { to: [{ id: "u" }] }),
  ).rejects.toMatchObject({ code: "unknown_event" });
  await expect(
    (h.notify as (...a: unknown[]) => Promise<string>)("ok", { n: "x" }, { to: [{ id: "u" }], channels: ["email"] }),
  ).rejects.toMatchObject({ code: "channel_not_allowed" });
});
