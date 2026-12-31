import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  errorCodeOf,
  plainSentence,
  rawError,
  reasonOf,
  sentenceFor,
} from "./errors.js";
import { IndexApiError } from "./index-api.js";
import { pushFailure, syncFailure } from "./sync-failure.js";

describe("plainSentence", () => {
  it.each([
    "The folder doesn't exist.",
    "The folder is inside the app's data folder. Pick one outside it, on another disk if you can.",
    "That code expired.",
    "claude wasn't found on this computer.",
  ])("keeps %s", (reason) => expect(plainSentence(reason)).toBe(reason));

  it.each([
    "ENOSPC: no space left on device, copyfile '/a' -> '/b'",
    "The copy of read-storage/base/1 doesn't match the original.",
    "error sending request for url (https://example.com/latest.json)",
    "The bridge stopped with code 1.",
    "node: bad option",
    "Set ISSUEYARD_HOME first.",
    "Can't open connections.json.",
    "fetch failed",
    "The Switchboard can't be reached.",
    "The reactor isn't open.",
    "",
  ])("puts %s under details", (reason) =>
    expect(plainSentence(reason)).toBeUndefined(),
  );
});

it("gives a reason only when it is a sentence, never an error's raw text", () => {
  expect(reasonOf(new IndexApiError("UNAUTHENTICATED", "no token"))).toBe(
    "Sign in to continue.",
  );
  expect(reasonOf("This session runs on another computer.")).toBe(
    "This session runs on another computer.",
  );
  for (const raw of [
    new Error('insert into "notifications" values ($1) - deadlock detected'),
    new IndexApiError("INTERNAL_SERVER_ERROR", "Bad things happened."),
    new TypeError("Cannot read properties of undefined (reading 'id')"),
    "spawn ENOENT",
    undefined,
  ])
    expect(reasonOf(raw)).toBeUndefined();
});

describe("sentenceFor", () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [
      new IndexApiError("NETWORK", "TypeError: Failed to fetch"),
      "We couldn't save this view. Check your connection and try again.",
    ],
    // During an update, before Issueyard is loaded there.
    [
      new IndexApiError("NETWORK", "HTTP 404"),
      "We couldn't save this view. Please try again in a moment.",
    ],
    [
      new IndexApiError("INTERNAL_SERVER_ERROR", "Bad things happened."),
      "We couldn't save this view. Please try again.",
    ],
    [
      new IndexApiError("UNKNOWN", "The row is gone."),
      "We couldn't save this view. Please try again.",
    ],
    [
      new Error("insert into views - deadlock detected"),
      "We couldn't save this view. Please try again.",
    ],
  ])("says what we couldn't do about %s, and logs the cause", (error, says) => {
    expect(sentenceFor(error, "save this view")).toBe(says);
    expect(logged).toHaveBeenCalledOnce();
  });

  it("gives the reason of an error that has one", () => {
    expect(
      sentenceFor(new IndexApiError("SLUG_TAKEN", "taken"), "save this view"),
    ).toBe("This address is taken. Try another one.");
    expect(logged).not.toHaveBeenCalled();
  });

  it("logs an error once whose code has no sentence", () => {
    const error = new IndexApiError("INTERNAL_SERVER_ERROR", "deadlock");
    expect(errorCodeOf(error)).toBe("INTERNAL_SERVER_ERROR");
    errorCodeOf(error);
    expect(logged).toHaveBeenCalledOnce();
    errorCodeOf(new IndexApiError("NETWORK", "offline"));
    expect(logged).toHaveBeenCalledOnce();
  });
});

it("writes an error in full, once", () => {
  expect(rawError("exit 1")).toBe("exit 1");
  expect(rawError(new Error("no parent"))).toBe("no parent");
  expect(rawError({ code: "UNKNOWN", message: "HTTP 500" })).toBe(
    "UNKNOWN: HTTP 500",
  );
  expect(rawError({ code: "ENOENT", message: "ENOENT: gone" })).toBe(
    "ENOENT: gone",
  );
  expect(rawError({ code: "500", message: "" })).toBe("500");
});

describe("syncFailure", () => {
  it("says what to do about each reason github-sync stores as a sentence", () => {
    for (const reason of [
      "Reconnect needed",
      "GitHub can't be reached.",
      "The repository can't be read with this connection.",
      "Issues are disabled on this repository.",
      "GitHub refused the request.",
    ])
      expect(syncFailure(reason).raw).toBeUndefined();
    expect(syncFailure("Reconnect needed").reconnect).toBe(true);
  });

  it("keeps a status code, and any other text, as the raw error", () => {
    const answered = syncFailure("GitHub answered 502.");
    expect(answered.title).not.toContain("502");
    expect(answered.raw).toBe("GitHub answered 502.");
    const other = syncFailure("Bad credentials");
    expect(`${other.title} ${other.text}`).not.toContain("Bad credentials");
    expect(other.raw).toBe("Bad credentials");
  });
});

it("keeps github-sync's reason for an unsent issue, but never a status", () => {
  expect(pushFailure("acme/api is archived on GitHub")).toBe(
    "acme/api is archived on GitHub",
  );
  expect(pushFailure("GitHub answered 502.")).toBe(
    "GitHub answered with an error.",
  );
});
