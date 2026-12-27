import { hkdfSync } from "node:crypto";
import { tokenKey } from "../github-sync/index.js";
import { hostAndPort } from "./public-post.js";

export const MAX_WEBHOOKS = 25;
export const MAX_DELIVERIES = 50;
export const MAX_NAME = 80;
export const MAX_PROJECTS = 200;

/** Changes that follow each other within this are one message. */
export const QUIET_MS = 5_000;
/** And none waits longer for the ones after it. */
export const LONGEST_MS = 30_000;
/** A new issue waits this long for its number. */
export const NUMBER_MS = 30_000;
/** What happened longer ago than this when it arrives isn't news. */
export const OLD_MS = 60 * 60_000;
/** Messages a minute, for each webhook. */
export const A_MINUTE = 30;
export const TESTS_A_MINUTE = 5;

// What comes in (`subgraphs/issueyard/incoming`).
/** An issue is told to others when at most this many of webhooks led to it. */
export const LONGEST_CHAIN = 3;
/** One that a webhook wrote to longer ago isn't what something new is about. */
export const CHAIN_MS = 60 * 60_000;
/** So often one after the other, each within this, is news going round. */
export const IN_A_ROW = 20;
export const IN_A_ROW_MS = 60_000;

/** How long after each failed try the next one comes. */
export const RETRY_MS = [20_000, 2 * 60_000, 10 * 60_000];
/** Nothing arrives later than this. */
export const TOO_LATE_MS = 15 * 60_000;
export const TRY_MS = 10_000;
/** A try that didn't end by then was cut off with its server. */
export const CLAIM_MS = 60_000;
/** How often to look for what another server, or this one before a restart, left. */
export const LOOK_MS = 15_000;

/**
 * What addresses and secrets are sealed with: a key of its own, made from
 * the one of the GitHub tokens (14 §6). Undefined when the server has none.
 */
export function webhookKey(): Buffer | undefined {
  const key = tokenKey();
  return (
    key && Buffer.from(hkdfSync("sha256", key, "", "issueyard/webhooks/v1", 32))
  );
}

/**
 * The places in ISSUEYARD_WEBHOOK_HOSTS that may be private and without
 * encryption, such as `localhost:3773`. One without a port counts for none.
 */
export function namedHosts(
  setting = process.env.ISSUEYARD_WEBHOOK_HOSTS,
): ReadonlySet<string> {
  const named = (setting ?? "")
    .split(",")
    .map((one) => one.trim())
    .filter(
      (one) =>
        /^[^/@?#\s]+:\d{1,5}$/.test(one) && URL.canParse(`http://${one}`),
    );
  return new Set(named.map((one) => hostAndPort(new URL(`http://${one}`))));
}
