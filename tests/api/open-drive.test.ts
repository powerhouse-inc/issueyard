// 18 `openDrive`: every drive is one workspace with several projects, set up
// on the first visit, on a Switchboard as a hosted environment runs it: the
// enforcement flags off, document permissions and default protection on, and
// a Switchboard that isn't signed in to Renown.
import type { Action } from "document-model";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Workspace } from "../../document-models/workspace/index.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { trustedTeam } from "../../scripts/trusted-team.ts";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import {
  projectFeatureFlags,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";
import { until } from "../harness/tracker/index.js";

type Opened = {
  openDrive: {
    workspaceId: string;
    driveId: string;
    slug: string;
    role: string | null;
  };
};

let renown: RenownDouble;
let switchboard: TestSwitchboard;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let mallory: TestIdentity;

async function send<T>(
  endpoint: string,
  query: string,
  variables: Record<string, unknown>,
  caller: TestIdentity,
) {
  const response = await fetch(`${switchboard.url}/graphql${endpoint}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      authorization: `Bearer ${await caller.bearerToken()}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as {
    data?: T | null;
    errors?: { message: string; extensions?: { code?: string } }[];
  };
  return { data: body.data ?? null, errors: body.errors ?? [] };
}

async function ok<T>(sent: ReturnType<typeof send<T>>): Promise<T> {
  const { data, errors } = await sent;
  expect(errors).toEqual([]);
  return data!;
}

const open = (
  driveId: string,
  caller: TestIdentity,
  displayName: string | null = null,
) =>
  send<Opened>(
    "/issueyard",
    `mutation ($driveId: PHID!, $displayName: String) { openDrive(driveId: $driveId, displayName: $displayName) { workspaceId driveId slug role } }`,
    { driveId, displayName },
    caller,
  );

/** A drive as Connect makes one: the person who creates it owns it. */
async function newDrive(caller: TestIdentity, name: string): Promise<string> {
  const { createEmptyDocument } = await ok(
    send<{ createEmptyDocument: { id: string } }>(
      "",
      `mutation { createEmptyDocument(documentType: "powerhouse/document-drive") { id } }`,
      {},
      caller,
    ),
  );
  const renamed = await switchboard.client.write.rename(
    createEmptyDocument.id,
    name,
  );
  await renamed.readable;
  return createEmptyDocument.id;
}

const grant = (
  driveId: string,
  member: TestIdentity,
  permission: "READ" | "WRITE",
) =>
  ok(
    send(
      "/auth",
      `mutation ($documentId: String!, $userAddress: String!, $permission: DocumentPermissionLevel!) { grantDocumentPermission(documentId: $documentId, userAddress: $userAddress, permission: $permission) { permission } }`,
      { documentId: driveId, userAddress: member.address, permission },
      alice,
    ),
  );

const createProject = (workspaceId: string, key: string) =>
  send<{ createProject: { projectId: string } }>(
    "/issueyard",
    `mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }`,
    { input: { workspaceId, key, name: `Project ${key}` } },
    alice,
  );

const documentTypes = async (driveId: string) => {
  const page = await switchboard.client.read.drives.listNodes(driveId);
  return page.results
    .map((node) => (node as { documentType?: string }).documentType ?? "")
    .sort((a, b) => a.localeCompare(b));
};

beforeAll(async () => {
  renown = await RenownDouble.start();
  [alice, bob, carol, mallory] = await Promise.all(
    ["alice", "bob", "carol", "mallory"].map((name) =>
      renown.identity(name, "user"),
    ),
  );
  switchboard = await startTestSwitchboard({
    renown,
    featureFlags: trustedTeam({ featureFlags: projectFeatureFlags(), auth: {} })
      .featureFlags,
    auth: {
      enabled: true,
      resolveIdentity: true,
      documentPermissions: { enabled: true },
      defaultProtection: true,
    },
    package: {
      documentModels: `${REPO_ROOT}/document-models/index.ts`,
      processors: `${REPO_ROOT}/processors/index.ts`,
      subgraphs: `${REPO_ROOT}/subgraphs/index.ts`,
    },
  });
}, 180_000);

afterAll(async () => {
  await switchboard?.stop();
  await renown?.stop();
});

describe("openDrive", () => {
  it("runs on a Switchboard that isn't signed in", () => {
    expect(switchboard.identity.address).toBeNull();
  });

  it("sets a drive up once, for whoever opens it first, and holds several projects", async () => {
    const driveId = await newDrive(alice, "Web Team!");
    const [first, second] = await Promise.all([
      ok(open(driveId, alice)),
      ok(open(driveId, alice)),
    ]);
    expect(first.openDrive).toMatchObject({
      driveId,
      slug: "web-team",
      role: "OWNER",
    });
    expect(second.openDrive).toEqual(first.openDrive);
    expect(await documentTypes(driveId)).toEqual([
      "issueyard/workspace",
      ...Array<string>(5).fill("powerhouse/reactor-group"),
    ]);

    const { workspaceId } = first.openDrive;
    const web = await ok(createProject(workspaceId, "WEB"));
    const api = await ok(createProject(workspaceId, "API"));
    expect(web.createProject.projectId).not.toBe(api.createProject.projectId);
    expect(
      (await documentTypes(driveId)).filter(
        (type) => type === "issueyard/project",
      ),
    ).toHaveLength(2);
  }, 60_000);

  it("gives the drive Issueyard's icon, and leaves one somebody chose", async () => {
    const icon = async (id: string) =>
      (
        (await switchboard.client.read.get(id)).state as unknown as {
          global: { icon?: string | null };
        }
      ).global.icon;
    const plain = await newDrive(alice, "Plain");
    await ok(open(plain, alice));
    const mark = readFileSync(`${REPO_ROOT}/ui/assets/brand/mark-96.webp`);
    expect(await icon(plain)).toBe(
      `data:image/webp;base64,${mark.toString("base64")}`,
    );

    const chosen = await newDrive(alice, "Chosen");
    const model = await switchboard.client.read.getDocumentModelModule(
      "powerhouse/document-drive",
    );
    const { setDriveIcon } = model.actions as unknown as Record<
      string,
      (input: object) => Action
    >;
    const set = await switchboard.client.write.execute(chosen, "main", [
      setDriveIcon({ icon: "https://example.com/icon.png" }),
    ]);
    await set.readable;
    await ok(open(chosen, alice));
    expect(await icon(chosen)).toBe("https://example.com/icon.png");
  }, 60_000);

  it("adds writers as members, readers as guests and strangers not at all", async () => {
    const driveId = await newDrive(alice, "Crew");
    await grant(driveId, carol, "READ");
    // A reader can't set a drive up.
    expect((await open(driveId, carol)).errors[0]?.extensions?.code).toBe(
      "FORBIDDEN",
    );
    const { workspaceId } = (await ok(open(driveId, alice))).openDrive;
    await grant(driveId, bob, "WRITE");
    expect((await ok(open(driveId, bob))).openDrive).toMatchObject({
      workspaceId,
      role: "MEMBER",
    });
    expect((await ok(open(driveId, carol))).openDrive.role).toBe("GUEST");
    expect((await open(driveId, mallory)).errors).toHaveLength(1);
    // Bob's role holds in the other mutations: a member makes no project.
    const refused = await send(
      "/issueyard",
      `mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }`,
      { input: { workspaceId, key: "BOB", name: "Bob" } },
      bob,
    );
    expect(refused.errors[0]?.extensions?.code).toBe("FORBIDDEN");
  }, 60_000);

  it("names a member who opened the drive before their name was known", async () => {
    const driveId = await newDrive(alice, "Names");
    const { workspaceId } = (await ok(open(driveId, alice))).openDrive;
    const name = async () =>
      (
        (await switchboard.client.read.get(workspaceId)).state as unknown as {
          global: { members: { displayName?: string | null }[] };
        }
      ).global.members.map((member) => member.displayName);
    await ok(open(driveId, alice, "Alice A."));
    expect(await name()).toEqual(["Alice A."]);
    // A name somebody already has stays.
    await ok(open(driveId, alice, "Someone else"));
    expect(await name()).toEqual(["Alice A."]);
  }, 60_000);

  it("takes members' names from Renown, and no short address for one", async () => {
    vi.stubEnv("ISSUEYARD_RENOWN_URL", renown.url);
    renown.account("bob", { username: "Bob B." });
    renown.account("carol", { username: "Carol" });
    const short = ({ address }: TestIdentity) =>
      `${address.slice(0, 6)}...${address.slice(-4)}`;
    const driveId = await newDrive(alice, "Renown");
    const { workspaceId } = (await ok(open(driveId, alice, "Alice A.")))
      .openDrive;
    const members = async () =>
      (
        (await switchboard.client.read.get(workspaceId)).state as unknown as {
          global: { members: { displayName: string | null; handle: string }[] };
        }
      ).global.members.map(({ displayName, handle }) => [displayName, handle]);
    await grant(driveId, bob, "WRITE");
    await ok(open(driveId, bob, short(bob)));
    expect(await members()).toEqual([
      ["Alice A.", "alice-a"],
      ["Bob B.", "bob-b"],
    ]);
    // Somebody whose short address was taken for a name before.
    await switchboard.client.write.execute(workspaceId, "main", [
      Workspace.actions.upsertMemberProfile({
        profile: {
          id: crypto.randomUUID(),
          address: carol.address,
          handle: carol.address.slice(2, 8).toLowerCase(),
          displayName: short(carol),
          joinedAt: new Date().toISOString(),
        } as never,
        at: new Date().toISOString(),
      }),
    ]);
    await ok(open(driveId, alice, "Alice A."));
    const named = await until(
      members,
      (all) => all[2]?.[0] === "Carol",
      10_000,
    );
    expect(named[2]).toEqual(["Carol", "carol"]);
    vi.unstubAllEnvs();
  }, 60_000);

  it("uses a workspace document somebody added by hand, and gives a second drive of the same name its own slug", async () => {
    const driveId = await newDrive(alice, "Crew");
    const draft = await switchboard.client.read.newDocument(
      "issueyard/workspace",
      { name: "by hand" },
    );
    const added = await switchboard.client.write.drives.addFile(driveId, draft);
    await added.readable;
    const { openDrive } = await ok(open(driveId, alice));
    expect(openDrive).toMatchObject({
      workspaceId: added.documentId,
      slug: "crew-2",
    });
  }, 60_000);

  it("numbers the issues of a project", async () => {
    const driveId = await newDrive(alice, "Numbers");
    const { workspaceId } = (await ok(open(driveId, alice))).openDrive;
    const { projectId } = (await ok(createProject(workspaceId, "NUM")))
      .createProject;
    const { Issue } = await import("../../document-models/issue/index.js");
    const { client } = switchboard;
    const added = await client.write.drives.addFile(
      driveId,
      await client.read.newDocument("issueyard/issue"),
    );
    await added.readable;
    const project = (await client.read.get(projectId)).state as unknown as {
      global: { statuses: { id: string }[] };
    };
    const job = await client.write.execute(added.documentId, "main", [
      Issue.actions.initIssue({
        projectId,
        title: "First",
        description: "",
        revisionId: "r1",
        statusId: project.global.statuses[0].id,
        sortKey: "a0",
        priority: "NONE",
        source: "NATIVE",
        at: new Date().toISOString(),
      } as never),
    ]);
    await job.readable;
    const numbered = await until(
      async () =>
        (
          (await client.read.get(added.documentId)).state as unknown as {
            global: { number?: number | null };
          }
        ).global.number,
      (number) => typeof number === "number",
      15_000,
    );
    expect(numbered).toBe(1);
  }, 60_000);
});
