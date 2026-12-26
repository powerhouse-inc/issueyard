// 18 `openDrive` where roles are enforced (04 "Roles as rosters"): a drive
// somebody made in Connect gets its policies when it is set up. People edit
// offline, and what their role doesn't allow is denied once it syncs.
// With DEFAULT_PROTECTION on, members can create issues since 6.3.12: an older
// Switchboard refuses the CREATE_DOCUMENT of a document that arrives by sync.
import { generateId, type Action } from "document-model";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  IssueV1,
  IssueV2,
  PlanV1,
  ProjectV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Issue } from "../../document-models/issue/index.js";
import { Project } from "../../document-models/project/index.js";
import { issuePolicy } from "../../document-models/issue/policy.js";
import type { RosterIds } from "../../document-models/shared/policy.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";
import { until } from "../harness/tracker/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

type IssueState = {
  title: string;
  number: number | null;
  comments: { body: string }[];
};
type Opened = { workspaceId: string; role: string | null };

const at = () => new Date().toISOString();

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
  "openDrive with roles enforced by $by",
  ({ policies, defaultProtection }) => {
    let renown: RenownDouble;
    let switchboard: TestSwitchboard;
    let alice: TestIdentity;
    let bob: TestIdentity;
    let gina: TestIdentity;
    let driveId: string;
    let workspaceId: string;
    let projectId: string;
    const peers: ClientPeer[] = [];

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
        await call<{ openDrive: Opened }>(
          "/issueyard",
          `mutation ($driveId: PHID!) { openDrive(driveId: $driveId) { workspaceId role } }`,
          { driveId },
          caller,
        )
      ).openDrive;

    const grant = (member: TestIdentity, permission: "READ" | "WRITE") =>
      call(
        "/auth",
        `mutation ($documentId: String!, $userAddress: String!, $permission: DocumentPermissionLevel!) { grantDocumentPermission(documentId: $documentId, userAddress: $userAddress, permission: $permission) { permission } }`,
        { documentId: driveId, userAddress: member.address, permission },
        alice,
      );

    /** A member's machine: a reactor of its own that syncs the drive. */
    async function machineOf(identity: TestIdentity) {
      const [group, drive] = await Promise.all(
        ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
          switchboard.client.read.getDocumentModelModule(type),
        ),
      );
      const peer = await startClientPeer({
        name: identity.name,
        identity,
        ...(policies ? {} : { featureFlags: OFF }),
        renown,
        switchboard,
        documentModels: [
          group,
          drive,
          AccountV1,
          ProjectV1,
          IssueV1,
          IssueV2,
          PlanV1,
          ViewV1,
          WorkspaceV1,
        ],
      });
      peers.push(peer);
      const remote = await peer.attachDrive(driveId);
      const pull = () => peer.syncManager.triggerPull(remote);
      await until(
        async () => {
          pull();
          return peer.client.read.get(projectId).catch(() => null);
        },
        Boolean,
        30_000,
      );
      return { peer, pull };
    }

    const rosters = async () =>
      (
        (await switchboard.client.read.get(workspaceId)).state as unknown as {
          global: { rosters: RosterIds };
        }
      ).global.rosters;

    /** Creates an issue as the app does: with the policy of its type. */
    async function createIssue(peer: ClientPeer, title: string) {
      const project = (await peer.client.read.get(projectId))
        .state as unknown as { global: { statuses: { id: string }[] } };
      const auth = issuePolicy(
        await rosters(),
        switchboard.identity.address ?? switchboard.identity.appKey,
      );
      const draft = await peer.client.read.newDocument("issueyard/issue", {
        ...(policies ? { initialState: { auth } } : {}),
      });
      if (policies) (draft.state as { auth?: unknown }).auth = auth;
      const added = await peer.client.write.drives.addFile(driveId, draft);
      await added.readable;
      await run(peer, added.documentId, [
        Issue.actions.initIssue({
          projectId,
          title,
          description: "",
          revisionId: randomUUID(),
          statusId: project.global.statuses[0].id,
          sortKey: "a0",
          priority: "NONE",
          source: "NATIVE",
          at: at(),
        } as never),
      ]);
      return added.documentId;
    }

    const run = async (peer: ClientPeer, id: string, actions: Action[]) => {
      const job = await peer.client.write.execute(id, "main", actions);
      await job.readable;
    };
    const issueOn = async (client: ClientPeer["client"], id: string) =>
      ((await client.read.get(id)).state as unknown as { global: IssueState })
        .global;
    const comment = (body: string) =>
      Issue.actions.addComment({
        id: generateId(),
        body,
        parentId: null,
        internal: false,
        at: at(),
      });

    beforeAll(async () => {
      renown = await RenownDouble.start();
      [alice, bob, gina] = await Promise.all(
        ["alice", "bob", "gina"].map((name) => renown.identity(name, "user")),
      );
      switchboard = await startTestSwitchboard({
        renown,
        // The tables need no address of the Switchboard's own.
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
      const created = await call<{ createEmptyDocument: { id: string } }>(
        "",
        `mutation { createEmptyDocument(documentType: "powerhouse/document-drive") { id } }`,
        {},
        alice,
      );
      driveId = created.createEmptyDocument.id;
      ({ workspaceId } = await open(alice));
      projectId = (
        await call<{ createProject: { projectId: string } }>(
          "/issueyard",
          `mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }`,
          { input: { workspaceId, key: "WEB", name: "Website" } },
          alice,
        )
      ).createProject.projectId;
    }, 180_000);

    afterAll(async () => {
      for (const peer of peers) await peer.stop();
      await switchboard?.stop();
      await renown?.stop();
    });

    it("makes writers members and readers guests, and keeps the drive usable for its owner", async () => {
      await grant(bob, "WRITE");
      await grant(gina, "READ");
      expect((await open(alice)).role).toBe("OWNER");
      expect((await open(bob)).role).toBe("MEMBER");
      expect((await open(gina)).role).toBe("GUEST");
    }, 60_000);

    it("lets a member work offline, and numbers the issue once it syncs", async () => {
      const { peer, pull } = await machineOf(bob);
      peer.link.online = false;
      const id = await createIssue(peer, "Made on a train");
      peer.link.online = true;
      const synced = await until(
        async () => {
          pull();
          return issueOn(switchboard.client, id).catch(() => null);
        },
        (issue) => typeof issue?.number === "number",
        30_000,
      );
      expect(synced).toMatchObject({ title: "Made on a train", number: 1 });
    }, 90_000);

    it("lets a guest comment offline and denies their other edits everywhere", async () => {
      const [issueId] = (
        await switchboard.client.read.drives.listNodes(driveId)
      ).results
        .filter(
          (node) =>
            (node as { documentType?: string }).documentType ===
            "issueyard/issue",
        )
        .map((node) => node.id);
      const { peer, pull } = await machineOf(gina);
      await until(
        async () => {
          pull();
          return issueOn(peer.client, issueId).catch(() => null);
        },
        Boolean,
        30_000,
      );
      // The tables name a guest on a new issue a moment after it arrives.
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      const arrives = (done: (state: IssueState) => boolean, ms: number) =>
        until(
          async () => {
            pull();
            return issueOn(switchboard.client, issueId);
          },
          done,
          ms,
        );
      peer.link.online = false;
      await run(peer, issueId, [comment("Looks good")]);
      peer.link.online = true;
      const issue = await arrives((state) => state.comments.length > 0, 30_000);
      expect(issue.comments.map((entry) => entry.body)).toEqual(["Looks good"]);

      // What a changed client might send. The app doesn't offer it to a guest.
      await run(peer, issueId, [
        Issue.actions.setTitle({ title: "Hijacked", at: at() }),
      ]).catch(() => undefined);
      const after = await arrives((state) => state.title === "Hijacked", 4_000);
      expect(after.title).toBe("Made on a train");
    }, 90_000);

    it("keeps project settings to admins, also for a member who edits offline", async () => {
      const { peer, pull } = await machineOf(bob);
      const nameOf = async () =>
        (
          (await switchboard.client.read.get(projectId)).state as unknown as {
            global: { name: string };
          }
        ).global.name;
      await run(peer, projectId, [
        Project.actions.setProjectDetails({ name: "Bob's", at: at() }),
      ]).catch(() => undefined);
      // Something Bob may do, so the wait has an end.
      const issueId = await createIssue(peer, "After it").catch(() => null);
      await until(
        async () => {
          pull();
          return issueId
            ? issueOn(switchboard.client, issueId).catch(() => null)
            : null;
        },
        Boolean,
        8_000,
      );
      expect(await nameOf()).toBe("Website");
    }, 90_000);

    it("lets an admin give access to the drive only while they are one", async () => {
      if (policies) return;
      const setRole = (role: string) =>
        call(
          "/issueyard",
          `mutation ($input: SetRoleInput!) { setRole(input: $input) }`,
          { input: { workspaceId, address: bob.address, role } },
          alice,
        );
      const share = () =>
        call(
          "/auth",
          `mutation ($d: String!, $a: String!) { grantDocumentPermission(documentId: $d, userAddress: $a, permission: READ) { permission } }`,
          { d: driveId, a: "0x00000000000000000000000000000000000000c4" },
          bob,
        );
      await expect(share()).rejects.toThrow();
      await setRole("ADMIN");
      await share();
      await setRole("MEMBER");
      await expect(share()).rejects.toThrow();
    }, 60_000);

    it("keeps a removed member out, whoever gave them access", async () => {
      await call(
        "/issueyard",
        `mutation ($w: PHID!, $address: EthereumAddress!) { removeMember(workspaceId: $w, address: $address) }`,
        { w: workspaceId, address: bob.address },
        alice,
      );
      await expect(open(bob)).rejects.toThrow();
    }, 60_000);
  },
);
