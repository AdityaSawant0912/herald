import { describe, expect, it } from "vitest";
import { slackChannel } from "../src/slack.js";

// Live smoke test against a real Slack workspace. Skipped unless both are set:
//   SLACK_TOKEN=xoxb-…  SLACK_TEST_CHANNEL=C…  pnpm vitest run test/slack.live.test.ts
const token = process.env.SLACK_TOKEN;
const channel = process.env.SLACK_TEST_CHANNEL;

describe.skipIf(!token || !channel)("slack live", () => {
  it("posts a message and returns channel:ts", async () => {
    const slack = slackChannel({ token: token! });
    const res = await slack.send({ text: `Herald smoke test ${new Date().toISOString()}` }, channel!, {
      idempotencyKey: "live",
      attempt: 1,
      notificationId: "live",
      deliveryId: "live",
      signal: AbortSignal.timeout(10_000),
    });
    expect(res.providerId).toMatch(/^[A-Z0-9]+:\d+\.\d+$/);
  });

  it("an unknown channel is a permanent error", async () => {
    const slack = slackChannel({ token: token! });
    const err = await slack
      .send({ text: "x" }, "C00000000", { idempotencyKey: "live", attempt: 1, notificationId: "live", deliveryId: "live" })
      .catch((e: unknown) => e);
    expect(slack.classifyError(err)).toEqual({ retryable: false });
  });
});
