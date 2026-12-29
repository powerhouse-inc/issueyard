import { describe, expect, it } from "vitest";
import type { ViewsWorkspace } from "../../views/model/workspace.js";
import { activityWords } from "./activity-words.js";

const data = {
  projects: [
    {
      statuses: [{ id: "s-done", name: "Done" }],
      labels: [{ id: "l-bug", name: "Bug" }],
    },
  ],
  members: [
    {
      address: "0xaa",
      handle: "ivan",
      displayName: "Ivan",
      avatarUrl: null,
      githubLogin: null,
    },
  ],
} as unknown as ViewsWorkspace;
const say = (
  type: string,
  family: string,
  summary: Record<string, unknown>,
  issueKey: string | null = "IY-1",
) => activityWords({ type, family, summary, issueKey }, data);
const field = (name: string, to: unknown) => ({
  changes: [{ field: name, from: null, to }],
});

describe("activityWords", () => {
  it.each([
    ["set_status", "STATUS", { to: "s-done" }, "moved IY-1 to Done"],
    [
      "add_label",
      "LABELS",
      { labelId: "l-bug" },
      "added the label Bug to IY-1",
    ],
    ["add_assignee", "PEOPLE", { address: "0xAA" }, "assigned IY-1 to Ivan"],
    ["remove_assignee", "PEOPLE", { githubLogin: "ivo" }, "took IY-1 off ivo"],
    [
      "add_relation",
      "RELATIONS",
      { kind: "DUPLICATES" },
      "marked IY-1 as a duplicate",
    ],
    ["agent_finished", "PEOPLE", {}, "finished working on IY-1"],
    ["restore", "ARCHIVE", {}, "restored IY-1"],
    [
      "set_priority",
      "FIELDS",
      field("priority", "URGENT"),
      "set the priority of IY-1 to Urgent",
    ],
    [
      "set_priority",
      "FIELDS",
      field("priority", "NONE"),
      "removed the priority of IY-1",
    ],
    [
      "set_dates",
      "FIELDS",
      field("dueDate", null),
      "removed the due date of IY-1",
    ],
  ])("says what %s did", (type, family, summary, words) => {
    expect(say(type, family, summary)).toBe(words);
  });

  it("stays general where it doesn't know the thing any more", () => {
    expect(say("set_status", "STATUS", { to: "deleted" })).toBe(
      "changed the status of IY-1",
    );
    expect(say("set_dates", "FIELDS", field("startDate", "2026-12-01"))).toBe(
      "edited IY-1",
    );
    expect(say("comment_added", "COMMENT", {}, null)).toBe(
      "commented on an issue",
    );
  });
});
