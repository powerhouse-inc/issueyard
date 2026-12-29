import { describe, expect, it } from "vitest";
import { inboxLine } from "./lines.js";

describe("inboxLine", () => {
  it("writes the line of each type", () => {
    expect(inboxLine("assigned", {}, { actor: "Alice" })).toBe(
      "Alice assigned you",
    );
    expect(inboxLine("mentioned", { in: "comment" }, { actor: "Alice" })).toBe(
      "Alice mentioned you in a comment",
    );
    expect(
      inboxLine("commented", {}, { actor: "Alice", excerpt: "first line…" }),
    ).toBe("Alice commented: first line…");
    expect(
      inboxLine(
        "status_changed",
        {},
        { actor: "Alice", fromStatus: "Todo", toStatus: "In Progress" },
      ),
    ).toBe("Alice changed status: Todo → In Progress");
    expect(
      inboxLine(
        "plan_ready",
        {},
        { actor: "Claude Code", human: "Alice", plan: "IY-42/P1" },
      ),
    ).toBe("Claude Code (for Alice) marked IY-42/P1 ready for review");
    expect(
      inboxLine(
        "sync_error",
        { repository: "acme/api", error: "Bad credentials" },
        {},
      ),
    ).toBe("Sync with acme/api failed");
    expect(inboxLine("forged_operation", {}, { issue: "IY-42" })).toBe(
      "An unauthorized automatic change on IY-42 was blocked",
    );
  });

  it("formats lists of 3+ fields, replaces all underscores, and falls back when names are missing", () => {
    expect(
      inboxLine(
        "github_conflict",
        { fields: ["title", "description", "labels"] },
        {},
      ),
    ).toBe("Title, description and labels changed on GitHub and here");
    expect(inboxLine("sync_error", {}, {})).toBe(
      "Sync with a repository failed",
    );
    expect(inboxLine("plan_ready", {}, { actor: "Alice" })).toBe(
      "Alice marked a plan ready for review",
    );
    expect(inboxLine("plan_commented", {}, { actor: "Alice" })).toBe(
      "Alice commented on a plan",
    );
    expect(inboxLine("agent_started", {}, { actor: "Claude" })).toBe(
      "Claude started working on an issue",
    );
    expect(inboxLine("edit_not_applied", {}, {})).toBe(
      "Your edit to an issue didn't apply because the description changed",
    );
    expect(
      inboxLine(
        "mentioned",
        { in: "issue_description_body" },
        { actor: "Alice" },
      ),
    ).toBe("Alice mentioned you in an issue description body");
  });
});
