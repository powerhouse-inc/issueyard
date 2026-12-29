// End-to-end checks for agent MCP instructions, schemas, reads and writes.
import {
  actionSignerIdentity,
  actionSigningTarget,
} from "@powerhousedao/shared/document-model";
import { generateId, type Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Initiative } from "../../document-models/initiative/index.js";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import { Project } from "../../document-models/project/index.js";
import { MCP_INSTRUCTIONS } from "../../packages/agent-client/src/index.js";
import {
  errorOf,
  pairAgent,
  structured,
  useRenownDouble,
  type PairedAgent,
} from "../harness/agents/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

let tracker: Tracker;
let restore: () => void;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let agent: PairedAgent;
let iyProjectId: string;
let otherProjectId: string;

async function asMember(
  identity: TestIdentity,
  documentId: string,
  action: Action,
) {
  const signature = await identity.signer.signAction(
    action,
    actionSigningTarget(action, documentId, "main"),
  );
  const signed = {
    ...action,
    context: {
      signer: {
        ...actionSignerIdentity(identity.signer),
        signatures: [signature],
      },
    },
  } as Action;
  const job = await tracker.switchboard.client.write.execute(
    documentId,
    "main",
    [signed],
  );
  await job.readable;
}

beforeAll(async () => {
  tracker = await startTracker();
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "acme");
  iyProjectId = await tracker.createProject(alice, workspace, "IY");
  otherProjectId = await tracker.createProject(alice, workspace, "OTHER");
  agent = await pairAgent(tracker, workspace, alice, {
    label: "Claude Code on alice-laptop",
  });
}, 240_000);

afterAll(async () => {
  agent?.dispose();
  restore?.();
  await tracker?.stop();
}, 30_000);

describe("agent MCP fixes", () => {
  it("returns MCP_INSTRUCTIONS from HTTP initialize", async () => {
    const answer = await agent.rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    expect(answer.status).toBe(200);
    expect((answer.body.result as { instructions?: string }).instructions).toBe(
      MCP_INSTRUCTIONS,
    );
  });

  it("creates an issue with ref and branch links, searches by GitHub issue ref, and formats activity", async () => {
    const created = structured<{ issue: { id: string; ref: string } }>(
      await agent.client.callTool("iy_issue_create", {
        project: "IY",
        title: "Linked work",
        links: [
          { kind: "pull_request", ref: "acme/api#30" },
          { kind: "github_issue", ref: "acme/api#12" },
          { kind: "branch", repository: "acme/api", name: "feat/x" },
        ],
      }),
    );
    const ref = created.issue.ref;

    // Wait for index to catch up so search and activity see the issue.
    await until(
      async () =>
        structured<{ issues: { issue: { ref: string } }[] }>(
          await agent.client.callTool("iy_search", { query: "acme/api#12" }),
        ).issues,
      (hits) => hits.some((hit) => hit.issue.ref === ref),
      15_000,
    );

    // Move status so activity records a status transition with real status names.
    await agent.client.callTool("iy_issue_update", {
      issue: ref,
      status: "In Progress",
    });

    const got = await until(
      async () =>
        structured<{
          issue: { activity: { type: string; summary?: string }[] };
        }>(await agent.client.callTool("iy_issue_get", { issue: ref })),
      (data) =>
        data.issue.activity.some((entry) => entry.type === "set_status"),
      15_000,
    );
    const statusEntry = got.issue.activity.find(
      (entry) => entry.type === "set_status",
    );
    expect(statusEntry?.summary).toContain("In Progress");
  });

  it("rejects self-parenting and cross-project parents on create and update", async () => {
    const iy = structured<{ issue: { ref: string } }>(
      await agent.client.callTool("iy_issue_create", {
        project: "IY",
        title: "Parent check IY",
      }),
    );
    const other = structured<{ issue: { ref: string } }>(
      await agent.client.callTool("iy_issue_create", {
        project: "OTHER",
        title: "Parent check OTHER",
      }),
    );

    const crossCreate = errorOf(
      await agent.client.callTool("iy_issue_create", {
        project: "IY",
        title: "Cross-project child",
        parent: other.issue.ref,
      }),
    );
    expect(crossCreate).toMatchObject({
      code: "invalid_input",
      details: { field: "parent" },
    });

    const selfUpdate = errorOf(
      await agent.client.callTool("iy_issue_update", {
        issue: iy.issue.ref,
        parent: iy.issue.ref,
      }),
    );
    expect(selfUpdate).toMatchObject({
      code: "invalid_input",
      details: { field: "parent" },
    });

    const crossUpdate = errorOf(
      await agent.client.callTool("iy_issue_update", {
        issue: iy.issue.ref,
        parent: other.issue.ref,
      }),
    );
    expect(crossUpdate).toMatchObject({
      code: "invalid_input",
      details: { field: "parent" },
    });
  });

  it("allows commenting on an archived plan and paginates issue comments with commentsNextBefore", async () => {
    const issue = structured<{ issue: { ref: string } }>(
      await agent.client.callTool("iy_issue_create", {
        project: "IY",
        title: "Plan and comments",
      }),
    );
    const plan = structured<{ plan: { ref: string } }>(
      await agent.client.callTool("iy_plan_create", {
        issue: issue.issue.ref,
        title: "Draft plan",
        body: "Step 1",
      }),
    );
    await agent.client.callTool("iy_plan_update", {
      plan: plan.plan.ref,
      status: "archived",
    });
    const commented = structured<{ comment: { id: string } }>(
      await agent.client.callTool("iy_plan_comment", {
        plan: plan.plan.ref,
        body: "Comment on archived plan",
      }),
    );
    expect(commented.comment.id).toBeTruthy();

    // Add 3 top-level comments and fetch with commentsLimit: 2.
    for (const body of ["First", "Second", "Third"]) {
      await agent.client.callTool("iy_comment_add", {
        issue: issue.issue.ref,
        body,
      });
    }
    const page1 = structured<{
      issue: { comments: { id: string; body: string }[] };
      commentsNextBefore?: string;
    }>(
      await agent.client.callTool("iy_issue_get", {
        issue: issue.issue.ref,
        commentsLimit: 2,
      }),
    );
    expect(page1.issue.comments.map((c) => c.body)).toEqual([
      "Second",
      "Third",
    ]);
    expect(page1.commentsNextBefore).toBe(page1.issue.comments[0].id);

    const page2 = structured<{
      issue: { comments: { id: string; body: string }[] };
      commentsNextBefore?: string;
    }>(
      await agent.client.callTool("iy_issue_get", {
        issue: issue.issue.ref,
        commentsLimit: 2,
        commentsBefore: page1.commentsNextBefore,
      }),
    );
    expect(page2.issue.comments.map((c) => c.body)).toEqual(["First"]);
    expect(page2.commentsNextBefore).toBeUndefined();
  });

  it("lists linked initiatives and empty labelGroups in iy_project_get", async () => {
    const groupId = generateId();
    await asMember(
      alice,
      iyProjectId,
      Project.actions.createLabelGroup({
        id: groupId,
        name: "EmptyGroup",
        color: "#123456",
        at: new Date().toISOString(),
      }),
    );
    const draft = await tracker.switchboard.client.read.newDocument(
      "issueyard/initiative",
      {
        initialState: {
          auth: initiativePolicy(workspace.rosters, workspace.botAddress),
        },
      },
    );
    const createdInit = await tracker.switchboard.client.write.drives.addFile(
      workspace.driveId,
      draft,
    );
    await createdInit.readable;
    await asMember(
      alice,
      createdInit.documentId,
      Initiative.actions.initInitiative({
        title: "Q1 Goals",
        description: "",
        projectIds: [iyProjectId],
        revisionId: generateId(),
        at: new Date().toISOString(),
      }),
    );

    const details = await until(
      async () =>
        structured<{
          labelGroups?: string[];
          initiatives?: { id: string; title: string }[];
        }>(await agent.client.callTool("iy_project_get", { project: "IY" })),
      (data) =>
        (data.labelGroups ?? []).includes("EmptyGroup") &&
        (data.initiatives ?? []).some((item) => item.title === "Q1 Goals"),
      15_000,
    );
    expect(details.labelGroups).toContain("EmptyGroup");
    expect(details.initiatives).toContainEqual({
      id: createdInit.documentId,
      title: "Q1 Goals",
    });
  });

  it("refuses iy_comment_edit in an archived project", async () => {
    const other = structured<{ issue: { ref: string } }>(
      await agent.client.callTool("iy_issue_create", {
        project: "OTHER",
        title: "Will archive project",
      }),
    );
    const added = structured<{ comment: { id: string } }>(
      await agent.client.callTool("iy_comment_add", {
        issue: other.issue.ref,
        body: "Original",
      }),
    );
    await asMember(
      alice,
      otherProjectId,
      Project.actions.archiveProject({ at: new Date().toISOString() }),
    );
    const denied = errorOf(
      await agent.client.callTool("iy_comment_edit", {
        issue: other.issue.ref,
        commentId: added.comment.id,
        body: "Edited after archive",
      }),
    );
    expect(denied).toMatchObject({
      code: "denied",
      details: { reason: "archived" },
    });
    expect(denied?.message).toContain("in Issueyard");
  });
});
