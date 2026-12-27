/** @module-tag slow */
// What Issueyard offers bots (subgraphs/issueyard/bots) on the kinds of
// Switchboard it runs on: a drive somebody made in Connect, with roles held by
// the documents or by the permission tables, and Issueyard's own host, which
// takes no writes through the reactor subgraph. The tools and changes
// themselves are tested next to their code.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import reactorWrites from "../../hosts/switchboard/plugins/reactor-writes.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import {
  allow,
  botContext,
  look,
  propose,
} from "../harness/assistants/index.js";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";
import { startTracker } from "../harness/tracker/index.js";

const OFF = {
  documentDecisions: false,
  authEnforcement: false,
  authGroups: false,
  authConditions: false,
};

describe.each([
  { by: "the documents' policies", policies: true, defaultProtection: false },
  { by: "the permission tables", policies: false, defaultProtection: false },
  {
    by: "the permission tables, with documents protected by default",
    policies: false,
    defaultProtection: true,
  },
])(
  "bots in a drive from Connect, with roles enforced by $by",
  ({ policies, defaultProtection }) => {
    let renown: RenownDouble;
    let switchboard: TestSwitchboard;
    let alice: TestIdentity;
    let bob: TestIdentity;
    let gina: TestIdentity;
    let eve: TestIdentity;
    let driveId: string;

    async function call<T>(
      endpoint: string,
      query: string,
      variables: Record<string, unknown>,
      caller: TestIdentity,
    ): Promise<T> {
      const response = await fetch(`${switchboard.url}/graphql${endpoint}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
          authorization: `Bearer ${await caller.bearerToken()}`,
        },
        body: JSON.stringify({ query, variables }),
      });
      const body = (await response.json()) as { data?: T; errors?: unknown[] };
      expect(body.errors ?? []).toEqual([]);
      return body.data!;
    }

    const open = async (caller: TestIdentity) =>
      (
        await call<{ openDrive: { workspaceId: string } }>(
          "/issueyard",
          `mutation ($driveId: PHID!) { openDrive(driveId: $driveId) { workspaceId } }`,
          { driveId },
          caller,
        )
      ).openDrive;

    const ctxFor = (...readers: TestIdentity[]) =>
      botContext(
        { switchboard },
        {
          driveId,
          readers,
          names: {
            [alice.address]: "Alice",
            [bob.address]: "Bob",
            [gina.address]: "Gina",
          },
        },
      );

    beforeAll(async () => {
      renown = await RenownDouble.start();
      [alice, bob, gina, eve] = await Promise.all(
        ["alice", "bob", "gina", "eve"].map((name) =>
          renown.identity(name, "user"),
        ),
      );
      switchboard = await startTestSwitchboard({
        renown,
        ...(policies ? { signInAs: "bot" } : { featureFlags: OFF }),
        auth: {
          enabled: true,
          resolveIdentity: true,
          documentPermissions: { enabled: true },
          defaultProtection,
        },
        package: {
          documentModels: `${REPO_ROOT}/document-models/index.ts`,
          processors: `${REPO_ROOT}/processors/index.ts`,
          subgraphs: `${REPO_ROOT}/subgraphs/index.ts`,
        },
      });
      driveId = (
        await call<{ createEmptyDocument: { id: string } }>(
          "",
          `mutation { createEmptyDocument(documentType: "powerhouse/document-drive") { id } }`,
          {},
          alice,
        )
      ).createEmptyDocument.id;
      const { workspaceId } = await open(alice);
      await call(
        "/issueyard",
        `mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }`,
        { input: { workspaceId, key: "API", name: "Interface" } },
        alice,
      );
      for (const [member, permission] of [
        [bob, "WRITE"],
        [gina, "READ"],
      ] as const) {
        await call(
          "/auth",
          `mutation ($documentId: String!, $userAddress: String!, $permission: DocumentPermissionLevel!) { grantDocumentPermission(documentId: $documentId, userAddress: $userAddress, permission: $permission) { permission } }`,
          { documentId: driveId, userAddress: member.address, permission },
          alice,
        );
        await open(member);
      }
    }, 180_000);

    afterAll(async () => {
      await switchboard?.stop();
      await renown?.stop();
    });

    it("adds an issue for a member, says its number and finds it again", async () => {
      const ctx = ctxFor(bob, alice, gina);
      const args = {
        title: "Added in a chat",
        priority: "high",
        assignees: ["Alice"],
      };
      const plan = await propose(ctx, "issueyard_add_issue", args);
      const answer = await allow(
        { switchboard },
        ctx,
        "issueyard_add_issue",
        args,
        plan,
        "change-1",
        { asker: "Bob", decided: "Bob" },
      );
      expect(answer.text).toBe("Added as API-1: Added in a chat.");
      const told = await look({ switchboard }, ctx, "issueyard_issue", {
        issue: "API-1",
      });
      expect(told.text).toContain("Assigned: Alice");
      expect(told.text).toContain("by Bob (through the bot Helper)");
      const { read } = switchboard.client;
      const issue = await read.get(answer.documents[0].id);
      // Policies only where the reactor holds to them, as in the app.
      const { auth } = issue.state as { auth?: { grants?: unknown[] } };
      expect((auth?.grants ?? []).length > 0).toBe(policies);
      const change = { issue: "API-1", status: "completed" };
      await allow(
        { switchboard },
        ctx,
        "issueyard_update_issue",
        change,
        await propose(ctx, "issueyard_update_issue", change),
        "change-2",
        { asker: "Gina", decided: "Alice" },
      );
      expect(
        (
          await look({ switchboard }, ctxFor(bob), "issueyard_issue", {
            issue: "API-1",
          })
        ).text,
      ).toContain("(completed)");
    }, 60_000);

    it("makes a project with an issue for an admin", async () => {
      const ctx = ctxFor(alice, bob, gina);
      const args = { name: "Timetracking", issues: [{ title: "Timesheets" }] };
      const plan = await propose(ctx, "issueyard_add_project", args);
      const answer = await allow(
        { switchboard },
        ctx,
        "issueyard_add_project",
        args,
        plan,
        "change-3",
        { asker: "Bob", decided: "Alice" },
      );
      expect(answer.text).toBe(
        "Made the project TIME Timetracking. Added as TIME-1: Timesheets.",
      );
      const { text } = await look(
        { switchboard },
        ctxFor(bob),
        "issueyard_overview",
      );
      expect(text).toContain("TIME Timetracking");
      await expect(
        propose(ctxFor(bob), "issueyard_add_project", { name: "Mine" }),
      ).rejects.toThrow("Only admins and owners");
    }, 60_000);

    it("changes nothing for a guest, and tells nothing to strangers", async () => {
      await expect(
        propose(ctxFor(gina), "issueyard_add_issue", { title: "Mine" }),
      ).rejects.toThrow("Guests can read and comment");
      const { text, documents } = await look(
        { switchboard },
        ctxFor(alice, eve),
        "issueyard_overview",
      );
      expect(text).toContain("Not everybody who can read this conversation");
      expect(documents).toEqual([]);
    }, 60_000);
  },
);

describe("bots on Issueyard's own host", () => {
  it("answer, but change nothing for a member, and say why", async () => {
    const tracker = await startTracker({
      plugins: {
        "./hosts/switchboard/plugins/reactor-writes.js": reactorWrites,
      },
    });
    try {
      const alice = await tracker.identity("alice");
      const bob = await tracker.identity("bob");
      const workspace = await tracker.createWorkspace(alice, "acme");
      await tracker.addMember(workspace, bob, "members");
      await tracker.createProject(alice, workspace, "API");
      const ctx = botContext(tracker, {
        driveId: workspace.driveId,
        readers: [bob],
        names: { [bob.address]: "Bob" },
      });
      expect((await look(tracker, ctx, "issueyard_overview")).text).toContain(
        "API",
      );
      const args = { title: "Refused" };
      const plan = await propose(ctx, "issueyard_add_issue", args);
      await expect(
        allow(tracker, ctx, "issueyard_add_issue", args, plan, "change", {
          asker: "Bob",
          decided: "Bob",
        }),
      ).rejects.toThrow(
        "takes changes for others only from its administrators",
      );
      // A project isn't left there without the issues it was for.
      const cara = await tracker.identity("cara");
      await tracker.addMember(workspace, cara, "admins");
      const hers = botContext(tracker, {
        driveId: workspace.driveId,
        readers: [cara],
        names: { [cara.address]: "Cara" },
      });
      const wish = { name: "Timetracking", issues: [{ title: "Timesheets" }] };
      await expect(
        allow(
          tracker,
          hers,
          "issueyard_add_project",
          wish,
          await propose(hers, "issueyard_add_project", wish),
          "change",
          { asker: "Cara", decided: "Cara" },
        ),
      ).rejects.toThrow("Nothing was changed: this Switchboard");
      expect(
        (await look(tracker, hers, "issueyard_overview")).text,
      ).not.toContain("Timetracking");
    } finally {
      await tracker.stop();
    }
  }, 240_000);
});
