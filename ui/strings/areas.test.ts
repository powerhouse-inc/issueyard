import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import { AREAS, messages, t } from "./index.js";

describe("string areas", () => {
  it("define each key in one file only", () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const [area, strings] of Object.entries(AREAS)) {
      for (const key of Object.keys(strings)) {
        if (seen.has(key)) twice.push(`${key} (${seen.get(key)}, ${area})`);
        seen.set(key, area);
      }
    }
    expect(twice).toEqual([]);
  });

  it("cover every key in messages", () => {
    const covered = new Set(
      Object.values(AREAS).flatMap((strings) => Object.keys(strings)),
    );
    const missing = Object.keys(messages).filter((key) => !covered.has(key));
    expect(missing).toEqual([]);
  });

  it("parse as ICU messages", () => {
    for (const strings of Object.values(AREAS))
      for (const message of Object.values(strings))
        expect(() => new IntlMessageFormat(message, "en")).not.toThrow();
  });

  it("use singular grammar for count = 1 in pluralized messages", () => {
    expect(t("github.add.labels", { matching: 1, toCreate: 2 })).toBe(
      "1 label matches, 2 will be created",
    );
    expect(t("incoming.deliveries.count", { count: 1 })).toBe("1 time");
    expect(
      t("cycles.progress.detail", { percent: 0, completed: 0, total: 1 }),
    ).toBe("0% · 0 of 1 issue");
    expect(t("dashboards.context.weeks", { count: 1 })).toBe("last week");
    expect(t("dashboards.context.days", { count: 1 })).toBe("last day");
    expect(t("settings.agents.keyDays.days", { count: 1 })).toBe("1 day");
    expect(t("settings.myAgents.summary.workspaces", { count: 1 })).toBe(
      "1 workspace",
    );
    expect(t("settings.myAgents.summary.different", { count: 1 })).toBe(
      "Different access in 1 workspace",
    );
    expect(t("settings.myAgents.revokeText.all", { count: 1 })).toBe(
      "all 1 workspace",
    );
    expect(t("inbox.row.changes", { count: 1 })).toBe("1 change");
    expect(t("github.add.large", { count: 1 })).toBe(
      "1 open GitHub issue will become issues. Import all of them?",
    );
  });

  it("keep user-facing copy free of stale milestone text, Powerhouse jargon, and spelling drift", () => {
    for (const [key, value] of Object.entries(messages)) {
      expect(value, key).not.toMatch(/Switchboard/i);
      expect(value, key).not.toMatch(/arrives in a later milestone/i);
      expect(value, key).not.toMatch(/arrives with cloud homes/i);
      expect(value, key).not.toMatch(/\bMiB\b/);
      expect(value, key).not.toMatch(/\bcancelled\b/i);
      expect(value, key).not.toMatch(/\bany more\b/i);
      expect(value, key).not.toBe("Retry");
    }
  });
});
