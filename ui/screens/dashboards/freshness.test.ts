import { describe, expect, it } from "vitest";
import { formatDate, formatTime } from "../../strings/index.js";
import { freshnessText, offlineUpdated } from "./freshness.js";

describe("dashboard freshness formatting", () => {
  it("uses formatTime for same-day offline timestamps", () => {
    const at = new Date(2026, 11, 10, 9, 5);
    const now = new Date(2026, 11, 10, 14, 0);
    expect(freshnessText({ at, offline: true }, now)).toBe(
      `Offline · updated ${formatTime(at)}`,
    );
  });

  it("includes the date when cached data is from an earlier day", () => {
    const at = new Date(2026, 11, 8, 9, 5);
    const now = new Date(2026, 11, 10, 14, 0);
    expect(offlineUpdated(at, now)).toBe(
      `Offline · updated ${formatDate(at, now)}, ${formatTime(at)}`,
    );
  });
});
