import { expect, it } from "vitest";
import {
  throughWebhook,
  WEBHOOK_NAME_MAX,
  webhookDoing,
  webhookOf,
} from "./webhook-label.js";
import { ACTOR_LABEL_MAX } from "./rules.js";

const label = throughWebhook("Monitor");
const ours = [{ appKey: "did:key:now" }, { appKey: "did:key:before" }];

it("names the webhook only where the workspace's own Switchboard signed", () => {
  expect(webhookOf({ label, address: null }, ours)).toBe("Monitor");
  expect(webhookOf({ label, appKey: "did:key:before" }, ours)).toBe("Monitor");
  // Somebody who calls themselves one.
  expect(webhookOf({ label, address: "0xabc" }, ours)).toBeNull();
  expect(
    webhookOf({ label, address: "0xabc", appKey: "did:key:mine" }, ours),
  ).toBeNull();
  expect(webhookOf({ label: "through the bot Helper" }, ours)).toBeNull();
  expect(webhookOf(null, ours)).toBeNull();
});

it("knows whose a status is by the comment of the same moment", () => {
  const at = "2026-12-01T10:00:00.000Z";
  const comments = [{ author: { label }, createdAt: at }];
  expect(webhookDoing("SET_STATUS", { at }, comments)).toBe("Monitor");
  expect(
    webhookDoing("SET_STATUS", { at: "2026-12-01T10:00:01.000Z" }, comments),
  ).toBeNull();
  expect(webhookDoing("SET_PRIORITY", { at }, comments)).toBeNull();
  expect(webhookDoing("ADD_COMMENT", { actorLabel: label }, [])).toBe(
    "Monitor",
  );
  expect(webhookDoing("INIT_ISSUE", { createdBy: { label } }, [])).toBe(
    "Monitor",
  );
  expect(
    webhookDoing("INIT_ISSUE", { createdBy: { label, address: "0xabc" } }, []),
  ).toBeNull();
});

it("leaves room for the longest name", () => {
  expect(throughWebhook("x".repeat(WEBHOOK_NAME_MAX))).toHaveLength(
    ACTOR_LABEL_MAX,
  );
});
