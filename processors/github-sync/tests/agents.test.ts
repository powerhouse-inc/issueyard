// 08 "Agents and GitHub": github-sync repeats the route's check for
// operations an agent's key signed, and holds what such an agent changed.
import { generateId } from "document-model";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Project } from "../../../document-models/project/index.js";
import { Issue } from "../../../document-models/issue/index.js";
import { Workspace } from "../../../document-models/workspace/index.js";
import {
  githubTime,
  type GitHubIssueState,
  type RepoState,
} from "../../../tests/harness/github/index.js";
import {
  ALICE,
  BOT,
  BOT_KEY,
  WORKSPACE_ID,
  World,
} from "../../../tests/harness/github/world.js";
import { behind } from "../../shared/index.js";

let world: World;

afterEach(async () => {
  await world?.close();
});

async function imported(
  count = 1,
): Promise<{ repo: RepoState; issue: string; issues: string[] }> {
  world = await World.start();
  await world.workspace();
  await world.project();
  await world.connectGhCli();
  const repo = world.github.addRepo({ owner: "acme", name: "api" });
  for (let i = 0; i < count; i++)
    world.github.addGitHubIssue(repo, {
      title: `Issue ${i + 1}`,
      body: `Body ${i + 1}`,
    });
  await world.bind(repo);
  await world.settle();
  const issues = repo.issues.map(
    (githubIssue) => world.issueOfGitHubIssue(githubIssue.number)!.id,
  );
  return { repo, issue: issues[0], issues };
}

async function poll(): Promise<void> {
  world.service.scheduler.noteActivity(WORKSPACE_ID);
  await world.advance(60_000);
}

const at = () => world.clock.iso();
const writes = () =>
  world.github.requests().filter((request) => request.method !== "GET");
const merge = (pr: GitHubIssueState) => {
  world.clock.advance(1_000);
  pr.updated_at = githubTime(world.clock.nowMs());
  pr.pull!.merged_at = pr.updated_at;
  pr.state = "closed";
  pr.closed_at = pr.updated_at;
};
/** The agent's `iy_issue_link`: a placeholder that github-sync fills in. */
const linkPull = (pr: GitHubIssueState) =>
  Issue.actions.addLink({
    id: `link-${pr.number}`,
    kind: "PULL_REQUEST",
    key: `github.com/acme/api#${pr.number}`,
    url: `https://github.com/acme/api/pull/${pr.number}`,
    source: "AGENT",
    closing: true,
    at: at(),
  });
const sendToGitHub = (issueId: string) =>
  world.route("POST", "github/issues/:issueId/retry", ALICE, {
    params: { issueId },
    body: {},
  });
const patches = () =>
  world.github.requests().filter((request) => request.method === "PATCH");
const pushState = async (issueId: string) =>
  (
    (await world.route("GET", "github/issues/:issueId", ALICE, {
      params: { issueId },
    })) as {
      body: {
        push: { heldFields: string[]; heldReason: string | null } | null;
      };
    }
  ).body.push;

describe("an agent's key without the route", () => {
  // AC 08-42
  it("holds a title an agent that may not post changed, until a member sends it", async () => {
    const { repo, issue } = await imported();
    const agent = await world.agent({ mayPostToGitHub: false });
    await world.asAgent(agent, issue, [
      Issue.actions.setTitle({ title: "Renamed by the agent", at: at() }),
    ]);
    await poll();
    expect(patches()).toEqual([]);
    expect(repo.issues[0].title).toBe("Issue 1");
    expect(await pushState(issue)).toMatchObject({
      heldFields: ["title"],
      heldReason: "AGENT",
    });

    const sent = await world.route(
      "POST",
      "github/issues/:issueId/retry",
      ALICE,
      { params: { issueId: issue }, body: {} },
    );
    expect(sent.status).toBe(200);
    await poll();
    expect(repo.issues[0].title).toBe("Renamed by the agent");
    expect(await pushState(issue)).toBeNull();
  });

  // AC 14-20
  it("never pushes a title a read-only agent signed, and records why", async () => {
    const { repo, issue } = await imported();
    const reader = await world.agent({
      access: "READ_ONLY",
      mayPostToGitHub: true,
    });
    await world.asAgent(reader, issue, [
      Issue.actions.setTitle({ title: "Renamed by a reader", at: at() }),
      Issue.actions.addComment({
        id: "agent-comment",
        body: "Posted?",
        parentId: null,
        internal: false,
        actorLabel: null,
        at: at(),
      }),
    ]);
    await poll();
    await poll();
    expect(
      world.github.requests().filter((request) => request.method !== "GET"),
    ).toEqual([]);
    expect(repo.issues[0].title).toBe("Issue 1");
    expect(await pushState(issue)).toMatchObject({
      heldFields: ["title"],
      heldReason: "AGENT",
    });
  });

  it("pushes an agent's change like a member's while it may post", async () => {
    const { repo, issue } = await imported();
    const poster = await world.agent({ mayPostToGitHub: true });
    await world.asAgent(poster, issue, [
      Issue.actions.setTitle({ title: "Renamed by a poster", at: at() }),
    ]);
    await poll();
    expect(repo.issues[0].title).toBe("Renamed by a poster");
  });
});

describe("the right to post is read where it decides something", () => {
  const rows = (issueId: string) => world.service.push.rows(issueId);
  const repositoryId = () => world.projectView().repositories[0].id;
  const setAgent = (action: Parameters<World["apply"]>[1][number]) =>
    world.apply(WORKSPACE_ID, [action], BOT, BOT_KEY);
  const idOf = (appKey: string) =>
    world.workspaceView().agents.find((agent) => agent.appKey === appKey)!.id;
  const rename = (title: string) => Issue.actions.setTitle({ title, at: at() });

  it("reads one document, and never the workspace, for an edit of an issue that isn't on GitHub", async () => {
    await imported(0);
    const issue = await world.nativeIssue();
    const read = vi.spyOn(world.service.ports, "read");
    await world.as(ALICE, issue, [rename("Only here")]);
    expect(read.mock.calls).toEqual([[world.projectId]]);
  });

  it("queues no publish an agent that may not post asks for, and one an agent that may post does", async () => {
    await imported(0);
    const request = () =>
      Issue.actions.requestPublish({ repositoryId: repositoryId(), at: at() });
    const denied = await world.nativeIssue();
    const silent = await world.agent({ mayPostToGitHub: false });
    expect(await world.asAgent(silent, denied, [request()])).toBe(true);
    expect(await rows(denied)).toEqual([]);

    const allowed = await world.nativeIssue();
    const poster = await world.agent({ mayPostToGitHub: true });
    await world.asAgent(poster, allowed, [request()]);
    expect(await rows(allowed)).toHaveLength(1);
  });

  it.each([
    [
      "may no longer post",
      (id: string) =>
        Workspace.actions.updateAgent({ id, mayPostToGitHub: false, at: at() }),
    ],
    [
      "is revoked",
      (id: string) => Workspace.actions.revokeAgent({ id, at: at() }),
    ],
  ])("holds the next edit once the agent %s", async (_name, change) => {
    const { repo, issue } = await imported();
    const agent = await world.agent({ mayPostToGitHub: true });
    await world.asAgent(agent, issue, [rename("While it may")]);
    await poll();
    expect(repo.issues[0].title).toBe("While it may");

    await setAgent(change(idOf(agent)));
    await world.asAgent(agent, issue, [rename("Too late")]);
    await poll();
    expect(repo.issues[0].title).toBe("While it may");
    expect(await pushState(issue)).toMatchObject({
      heldFields: ["title"],
      heldReason: "AGENT",
    });
  });

  it("queues no push when an agent that may not post links, resumes or resolves", async () => {
    const { repo, issues } = await imported(2);
    const [stopped, conflicted] = issues;
    const agent = await world.agent({ mayPostToGitHub: false });

    const stop = () => Issue.actions.stopTracking({ reason: "USER", at: at() });
    const resume = () =>
      Issue.actions.resumeTracking({ repositoryId: repositoryId(), at: at() });
    await world.as(ALICE, stopped, [stop()]);
    expect(await world.asAgent(agent, stopped, [resume()])).toBe(true);
    expect(await rows(stopped)).toEqual([]);
    await world.as(ALICE, stopped, [stop(), resume()]);
    expect(await rows(stopped)).toHaveLength(1);

    await world.as(ALICE, conflicted, [rename("Local")]);
    world.github.editGitHubIssue(repo, 2, { title: "GitHub" });
    await poll();
    await world.advance(30_000);
    expect(world.issue(conflicted).github!.conflict).not.toBeNull();
    const before = await rows(conflicted);
    const resolved = await world.asAgent(agent, conflicted, [
      Issue.actions.resolveConflict({
        keep: "LOCAL",
        revisionId: generateId(),
        at: at(),
      }),
    ]);
    expect(resolved).toBe(true);
    expect(await rows(conflicted)).toEqual(before);

    const number = world.github.addGitHubIssue(repo, {
      title: "Existing",
      body: "",
    }).number;
    const native = await world.nativeIssue();
    const prepared = await world.route("POST", "github/issue/prepare", ALICE, {
      body: {
        workspaceId: WORKSPACE_ID,
        repositoryId: repositoryId(),
        number,
      },
    });
    const linked = await world.asAgent(agent, native, [
      Issue.actions.linkGithubIssue({
        ...(prepared.body as object),
        keep: "REMOTE",
        revisionId: generateId(),
        at: at(),
      } as never),
    ]);
    expect(linked).toBe(true);
    expect(await rows(native)).toEqual([]);
  });

  it("lets any edit delay a waiting publish, and an agent that may not post cancel it", async () => {
    await imported(0);
    const issue = await world.nativeIssue();
    await world.as(ALICE, issue, [
      Issue.actions.requestPublish({ repositoryId: repositoryId(), at: at() }),
    ]);
    const [first] = await rows(issue);
    world.clock.advance(10_000);
    await world.as(ALICE, issue, [rename("One more word")]);
    const [second] = await rows(issue);
    expect(second.dueAt.getTime() - first.dueAt.getTime()).toBe(10_000);
    expect(second.dueAt.getTime() - world.clock.nowMs()).toBe(30_000);

    const agent = await world.agent({ mayPostToGitHub: false });
    await world.asAgent(agent, issue, [
      Issue.actions.cancelPublish({ at: at() }),
    ]);
    expect(await rows(issue)).toEqual([]);
  });
});

describe("automation an agent sets off (D29)", () => {
  // AC 08-46
  it("moves an issue for an already-merged PR an agent linked and holds the close until a member sends it", async () => {
    const { repo, issue } = await imported();
    const pr = world.github.addPull(repo, { title: "Old work", head: "old" });
    merge(pr);
    await poll();
    const agent = await world.agent({ mayPostToGitHub: true });
    const before = writes().length;
    await world.asAgent(agent, issue, [linkPull(pr)]);
    await world.advance(6 * 60_000);
    expect(world.issue(issue).statusId).toBe("status-done");
    expect(writes().length).toBe(before);
    expect(repo.issues[0].state).toBe("open");
    expect(await pushState(issue)).toMatchObject({
      heldFields: ["state"],
      heldReason: "AGENT_AUTOMATION",
    });

    expect((await sendToGitHub(issue)).status).toBe(200);
    await poll();
    expect(repo.issues[0].state).toBe("closed");
  });

  // AC 08-46
  it("holds the tracked children an agent's close of a native parent moves", async () => {
    const { repo, issues } = await imported(2);
    await world.as(ALICE, world.projectId, [
      Project.actions.setAutomation({
        automation: {
          agentStartedStatusId: null,
          prOpenedStatusId: "status-in-review",
          prMergedStatusId: "status-done",
          autoArchive: { completedDays: 28, canceledDays: 7 },
          completeParentWhenChildrenDone: false,
          closeChildrenWhenParentCloses: true,
        },
        at: at(),
      }),
    ]);
    const parent = await world.nativeIssue({ title: "Parent" });
    for (const child of issues)
      await world.as(ALICE, child, [
        Issue.actions.setParent({ parentId: parent, at: at() }),
      ]);
    const agent = await world.agent({ mayPostToGitHub: true });
    const before = writes().length;
    await world.asAgent(agent, parent, [
      Issue.actions.setStatus({
        statusId: "status-done",
        sortKey: "a0",
        at: at(),
      }),
    ]);
    await poll();
    for (const child of issues) {
      expect(world.issue(child).statusId).toBe("status-done");
      const { id } = world.docs.get(child)!.operations.global.at(-1)!.action;
      expect(behind(id)).toMatchObject({
        appKey: agent,
        through: "through an automatic step",
      });
      expect(await pushState(child)).toMatchObject({
        heldFields: ["state"],
        heldReason: "AGENT_AUTOMATION",
      });
    }
    expect(writes().length).toBe(before);
    expect(repo.issues.map((githubIssue) => githubIssue.state)).toEqual([
      "open",
      "open",
    ]);

    await sendToGitHub(issues[0]);
    await poll();
    expect(repo.issues.map((githubIssue) => githubIssue.state)).toEqual([
      "closed",
      "open",
    ]);
  });

  // AC 08-46
  it("closes the GitHub issue with no hold when the PR merges after an agent linked it", async () => {
    const { repo, issue } = await imported();
    const pr = world.github.addPull(repo, { title: "New work", head: "new" });
    await poll();
    const agent = await world.agent({ mayPostToGitHub: false });
    await world.asAgent(agent, issue, [linkPull(pr)]);
    await world.advance(6 * 60_000);
    expect(world.issue(issue).links).toEqual([
      expect.objectContaining({ state: "open" }),
    ]);

    merge(pr);
    await world.advance(6 * 60_000);
    expect(world.issue(issue).statusId).toBe("status-done");
    expect(repo.issues[0].state).toBe("closed");
    expect(await pushState(issue)).toBeNull();
  });
});
