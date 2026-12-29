import { describe, expect, it } from "vitest";
import { postingDenial, publishDecision } from "./posting.js";
import { archivedDenial } from "./tools.js";
import {
  resolveStatus,
  type AgentRecord,
  type IssueRecord,
  type ProjectRecord,
} from "./world.js";

const project = (overrides: Partial<ProjectRecord> = {}): ProjectRecord =>
  ({
    id: "proj-1",
    key: "IY",
    name: "Issueyard",
    archivedAt: null,
    statuses: [
      {
        id: "s-backlog",
        name: "Backlog",
        category: "BACKLOG",
        isDefault: true,
      },
      { id: "s-todo", name: "Todo", category: "UNSTARTED", isDefault: true },
      {
        id: "s-progress",
        name: "In Progress",
        category: "STARTED",
        isDefault: true,
      },
      {
        id: "s-started-custom",
        name: "Started",
        category: "STARTED",
        isDefault: false,
      },
      { id: "s-done", name: "Done", category: "COMPLETED", isDefault: true },
    ],
    repositories: [
      {
        id: "repo-1",
        owner: "acme",
        name: "api",
        syncMode: "TWO_WAY",
        isDefault: true,
        publishNewIssues: true,
      },
    ],
    ...overrides,
  }) as unknown as ProjectRecord;

const agent = (overrides: Partial<AgentRecord> = {}): AgentRecord =>
  ({
    id: "agent-1",
    appKey: "did:key:agent",
    label: "Bot",
    access: "ISSUES",
    mayPostToGitHub: false,
    revokedAt: null,
    ...overrides,
  }) as unknown as AgentRecord;

const trackedIssue = (
  overrides: Partial<IssueRecord["state"]> = {},
): IssueRecord =>
  ({
    id: "issue-1",
    state: {
      statusId: "s-todo",
      archivedAt: null,
      github: { tracking: "TRACKED", repositoryId: "repo-1" },
      ...overrides,
    },
  }) as unknown as IssueRecord;

describe("resolveStatus", () => {
  it("matches exact status name before category default", () => {
    const p = project();
    expect(resolveStatus(p, "Started")).toMatchObject({
      id: "s-started-custom",
      name: "Started",
    });
    // Category fallback still picks the category default when no status has that name.
    expect(resolveStatus(p, "unstarted")).toMatchObject({
      id: "s-todo",
      name: "Todo",
    });
  });

  it("lists the project's statuses and categories when the status is unknown", () => {
    const result = resolveStatus(project(), "Working");
    expect(result).toMatchObject({
      code: "not_found",
      details: {
        kind: "status",
        ref: "Working",
        statuses: [
          { name: "Backlog", category: "backlog" },
          { name: "Todo", category: "unstarted" },
          { name: "In Progress", category: "started" },
          { name: "Started", category: "started" },
          { name: "Done", category: "completed" },
        ],
      },
    });
    if ("message" in result) {
      expect(result.message).toContain("In Progress (started)");
      expect(result.message).toContain("Todo (unstarted)");
    }
  });
});

describe("posting and archive messages", () => {
  it("points GitHub-posting denials to Post to GitHub in Settings → Your agents", () => {
    const p = project();
    const a = agent();
    const comment = postingDenial({
      tool: "iy_comment_add",
      agent: a,
      issue: trackedIssue(),
      project: p,
      internal: false,
    });
    const update = postingDenial({
      tool: "iy_issue_update",
      agent: a,
      issue: trackedIssue(),
      project: p,
      fields: ["title"],
    });
    const publish = publishDecision(p, a, true);
    for (const denial of [comment, update, publish]) {
      expect(denial).toMatchObject({
        code: "denied",
        message: expect.stringContaining(
          'turn on "Post to GitHub" in Settings → Your agents.',
        ),
      });
    }
  });

  it("says in Issueyard rather than in Connect for archived issues and projects", () => {
    const issueArchived = archivedDenial({
      issue: trackedIssue({ archivedAt: "2026-12-01T00:00:00.000Z" }),
      project: project(),
    });
    expect(issueArchived?.message).toContain("in Issueyard");
    expect(issueArchived?.message).not.toContain("in Connect");

    const projectArchived = archivedDenial({
      issue: trackedIssue(),
      project: project({ archivedAt: "2026-12-01T00:00:00.000Z" }),
    });
    expect(projectArchived?.message).toContain("in Issueyard");
    expect(projectArchived?.message).not.toContain("in Connect");
  });
});
