// 18 `addMembers` (04 "Adding people by address"): an owner or an admin adds
// wallet addresses with a role before their people have come. The role comes
// first and the drive follows it, they have no profile until they open the
// drive, and removing them ends their access to it. Both ways of enforcing
// roles, and the hosted one with documents protected by default.
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RosterIds } from "../../document-models/shared/policy.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { ADD_MEMBERS_MAX } from "../../subgraphs/issueyard/members.js";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";

type Added = {
  address: string;
  role: string;
  added: boolean;
  arrived: boolean;
};
type Answer<T> = {
  data?: T | null;
  errors?: { message: string; extensions?: { code?: string } }[];
};

const OFF = {
  documentDecisions: false,
  authEnforcement: false,
  authGroups: false,
  authConditions: false,
};

const ADD = `mutation ($input: AddMembersInput!) { addMembers(input: $input) { address role added arrived } }`;
const SET_ROLE = `mutation ($input: SetRoleInput!) { setRole(input: $input) }`;
const REMOVE = `mutation ($w: PHID!, $address: EthereumAddress!) { removeMember(workspaceId: $w, address: $address) }`;
const OPEN = `mutation ($driveId: PHID!, $name: String) { openDrive(driveId: $driveId, displayName: $name) { workspaceId role } }`;

describe.each([
  {
    by: "the permission tables, with documents protected by default",
    policies: false,
    // What each role gets on the drive where the tables hold the roles.
    level: { OWNER: "ADMIN", ADMIN: "ADMIN", MEMBER: "WRITE", GUEST: "READ" },
  },
  {
    by: "the documents' policies",
    policies: true,
    // The policies decide what a role may do; the drive only lets them in.
    level: { OWNER: "WRITE", ADMIN: "WRITE", MEMBER: "WRITE", GUEST: "WRITE" },
  },
])("addMembers with roles enforced by $by", ({ policies, level }) => {
  let renown: RenownDouble;
  let switchboard: TestSwitchboard;
  let tables: DocumentPermissionService;
  let people: Record<string, TestIdentity>;
  let driveId: string;
  let workspaceId: string;

  const lower = (name: string) => people[name].address.toLowerCase();

  async function ask<T>(
    endpoint: string,
    query: string,
    variables: Record<string, unknown>,
    caller: string,
  ): Promise<Answer<T>> {
    const response = await fetch(`${switchboard.url}/graphql${endpoint}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
        authorization: `Bearer ${await people[caller].bearerToken()}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    return (await response.json()) as Answer<T>;
  }

  async function ok<T>(answer: Promise<Answer<T>>): Promise<T> {
    const body = await answer;
    expect(body.errors ?? []).toEqual([]);
    return body.data!;
  }

  const code = async (answer: Promise<Answer<unknown>>) =>
    (await answer).errors?.[0]?.extensions?.code;

  const add = (caller: string, names: string[], role: string) =>
    ask<{ addMembers: Added[] }>(
      "/issueyard",
      ADD,
      {
        input: {
          workspaceId,
          addresses: names.map((name) =>
            name in people ? people[name].address : name,
          ),
          role,
        },
      },
      caller,
    );

  const open = (caller: string, name?: string) =>
    ask<{ openDrive: { workspaceId: string; role: string | null } }>(
      "/issueyard",
      OPEN,
      { driveId, name: name ?? null },
      caller,
    );

  const setRole = (caller: string, name: string, role: string) =>
    ask(
      "/issueyard",
      SET_ROLE,
      {
        input: { workspaceId, address: people[name].address, role },
      },
      caller,
    );

  const remove = (caller: string, name: string) =>
    ask(
      "/issueyard",
      REMOVE,
      { w: workspaceId, address: people[name].address },
      caller,
    );

  async function workspace() {
    return (
      (await switchboard.client.read.get(workspaceId)).state as unknown as {
        global: {
          rosters: RosterIds;
          members: { address: string; displayName?: string | null }[];
        };
      }
    ).global;
  }

  /** Who a role roster holds, as the roster document says. */
  async function rosterOf(role: "owners" | "admins" | "members" | "guests") {
    const { rosters } = await workspace();
    const roster = await switchboard.client.read.get(rosters[role]);
    return (roster.state as unknown as { global: { members: string[] } }).global
      .members;
  }

  const profiles = async () =>
    (await workspace()).members.map((member) => member.address.toLowerCase());

  const onDrive = (name: string) =>
    tables.getUserPermission(driveId, lower(name));

  beforeAll(async () => {
    renown = await RenownDouble.start();
    const names = [
      "alice",
      "bob",
      "carol",
      "gina",
      "dave",
      "erin",
      "frank",
      "heidi",
      "ivan",
      "judy",
      "mallory",
    ];
    const identities = await Promise.all(
      names.map((name) => renown.identity(name, "user")),
    );
    people = Object.fromEntries(
      names.map((name, index) => [name, identities[index]]),
    );
    switchboard = await startTestSwitchboard({
      renown,
      ...(policies ? { signInAs: "bot" } : { featureFlags: OFF }),
      auth: {
        enabled: true,
        resolveIdentity: true,
        documentPermissions: { enabled: true },
        defaultProtection: !policies,
      },
      package: {
        documentModels: `${REPO_ROOT}/document-models/index.ts`,
        processors: `${REPO_ROOT}/processors/index.ts`,
        subgraphs: `${REPO_ROOT}/subgraphs/index.ts`,
      },
    });
    tables = (
      switchboard.handle as unknown as {
        api: { documentPermissionService: DocumentPermissionService };
      }
    ).api.documentPermissionService;
    const created = await ok(
      ask<{ createEmptyDocument: { id: string } }>(
        "",
        `mutation { createEmptyDocument(documentType: "powerhouse/document-drive") { id } }`,
        {},
        "alice",
      ),
    );
    driveId = created.createEmptyDocument.id;
    workspaceId = (await ok(open("alice"))).openDrive.workspaceId;
  }, 180_000);

  afterAll(async () => {
    await switchboard.stop();
    await renown.stop();
  });

  // AC 04-25
  it("gives three addresses three roles and the drive that goes with each, and no profile before they come", async () => {
    expect((await ok(add("alice", ["bob"], "ADMIN"))).addMembers).toEqual([
      { address: lower("bob"), role: "ADMIN", added: true, arrived: false },
    ]);
    await ok(add("alice", ["carol"], "MEMBER"));
    await ok(add("alice", ["gina"], "GUEST"));

    expect(await rosterOf("admins")).toContain(lower("bob"));
    expect(await rosterOf("members")).toContain(lower("carol"));
    expect(await rosterOf("guests")).toContain(lower("gina"));
    expect(await onDrive("bob")).toBe(level.ADMIN);
    expect(await onDrive("carol")).toBe(level.MEMBER);
    expect(await onDrive("gina")).toBe(level.GUEST);
    // Not here yet: a role, and no profile.
    expect(await profiles()).toEqual([lower("alice")]);
  }, 60_000);

  it("lets each of them in with that role the first time they open the drive, with the name they go by, and a stranger not at all", async () => {
    expect((await ok(open("bob", "Bob B."))).openDrive.role).toBe("ADMIN");
    expect((await ok(open("carol"))).openDrive.role).toBe("MEMBER");
    expect((await ok(open("gina"))).openDrive.role).toBe("GUEST");
    const { members } = await workspace();
    expect(members.map((member) => member.address.toLowerCase())).toEqual([
      lower("alice"),
      lower("bob"),
      lower("carol"),
      lower("gina"),
    ]);
    expect(
      members.find((member) => member.address.toLowerCase() === lower("bob"))
        ?.displayName,
    ).toBe("Bob B.");
    // A second visit adds nothing.
    await ok(open("bob", "Bob B."));
    expect((await profiles()).filter((a) => a === lower("bob"))).toHaveLength(
      1,
    );

    expect((await open("mallory")).errors ?? []).not.toEqual([]);
    expect(await onDrive("mallory")).toBeNull();
    expect(await profiles()).not.toContain(lower("mallory"));
  }, 60_000);

  it("answers them from the index as soon as the drive is open", async () => {
    await ok(add("alice", ["ivan"], "GUEST"));
    await ok(open("ivan"));
    await ok(
      ask(
        "/issueyard",
        `query ($w: PHID!) { inboxCount(workspaceId: $w) { __typename } }`,
        { w: workspaceId },
        "ivan",
      ),
    );
    await ok(remove("alice", "ivan"));
  }, 60_000);

  it("lets nobody give more than they have: only an owner adds an owner, and a member, a guest or a stranger adds nobody", async () => {
    expect(await code(add("bob", ["dave"], "OWNER"))).toBe("FORBIDDEN");
    expect(await code(add("carol", ["dave"], "GUEST"))).toBe("FORBIDDEN");
    expect(await code(add("gina", ["dave"], "GUEST"))).toBe("FORBIDDEN");
    expect(await code(add("mallory", ["dave"], "GUEST"))).toBe("NOT_FOUND");
    for (const roster of ["owners", "admins", "members", "guests"] as const)
      expect(await rosterOf(roster)).not.toContain(lower("dave"));
    expect(await onDrive("dave")).toBeNull();

    // An admin adds an admin, and an owner an owner.
    expect(
      (await ok(add("bob", ["dave"], "ADMIN"))).addMembers[0],
    ).toMatchObject({ role: "ADMIN", added: true });
    expect(
      (await ok(add("alice", ["erin"], "OWNER"))).addMembers[0],
    ).toMatchObject({ role: "OWNER", added: true });
    expect(await onDrive("erin")).toBe(level.OWNER);
  }, 60_000);

  it("leaves somebody who is added again as they are, and takes each address once", async () => {
    // Carol is here as a member; Dave was added as an admin and hasn't come.
    const again = (
      await ok(
        add(
          "alice",
          [
            "carol",
            "dave",
            "frank",
            people.frank.address.toUpperCase().replace("0X", "0x"),
          ],
          "GUEST",
        ),
      )
    ).addMembers;
    expect(again).toEqual([
      { address: lower("carol"), role: "MEMBER", added: false, arrived: true },
      { address: lower("dave"), role: "ADMIN", added: false, arrived: false },
      { address: lower("frank"), role: "GUEST", added: true, arrived: false },
    ]);
    expect(await rosterOf("guests")).not.toContain(lower("carol"));
    expect(await onDrive("carol")).toBe(level.MEMBER);
    expect(
      (await rosterOf("guests")).filter((a) => a === lower("frank")),
    ).toHaveLength(1);
  }, 60_000);

  it("changes the role of somebody who hasn't come, who still has no profile until they do", async () => {
    await ok(setRole("alice", "frank", "MEMBER"));
    expect(await rosterOf("members")).toContain(lower("frank"));
    expect(await rosterOf("guests")).not.toContain(lower("frank"));
    expect(await onDrive("frank")).toBe(level.MEMBER);
    expect(await profiles()).not.toContain(lower("frank"));
    expect((await ok(open("frank"))).openDrive.role).toBe("MEMBER");
    expect(await profiles()).toContain(lower("frank"));
  }, 60_000);

  it("ends the access to the drive of somebody who is removed, whether they had come or not, and lets them be added again", async () => {
    // Dave hasn't come; Carol has.
    await ok(remove("alice", "dave"));
    await ok(remove("alice", "carol"));
    for (const name of ["dave", "carol"]) {
      expect(await onDrive(name)).toBeNull();
      expect((await open(name)).errors ?? []).not.toEqual([]);
      expect(await profiles()).not.toContain(lower(name));
    }
    expect(await rosterOf("admins")).not.toContain(lower("dave"));
    expect(await rosterOf("members")).not.toContain(lower("carol"));

    expect((await ok(add("alice", ["carol"], "GUEST"))).addMembers).toEqual([
      { address: lower("carol"), role: "GUEST", added: true, arrived: false },
    ]);
    expect(await onDrive("carol")).toBe(level.GUEST);
    expect((await ok(open("carol"))).openDrive.role).toBe("GUEST");
    expect(await profiles()).toContain(lower("carol"));
  }, 60_000);

  it("gives nobody the drive when the role can't be written, and finishes when the drive can't be given at first", async () => {
    // The role fails: nothing of it is left, the drive included.
    const write = vi
      .spyOn(switchboard.client.write, "execute")
      .mockRejectedValueOnce(new Error("injected failure"));
    const refused = await add("alice", ["heidi"], "MEMBER");
    write.mockRestore();
    expect(refused.errors ?? []).not.toEqual([]);
    expect(await rosterOf("members")).not.toContain(lower("heidi"));
    expect(await onDrive("heidi")).toBeNull();

    // The role is written and the drive can't be given: the call says so and
    // the role is kept. Adding again gives the drive.
    const grant = vi
      .spyOn(tables, "grantPermission")
      .mockRejectedValue(new Error("injected failure"));
    const half = await add("alice", ["heidi"], "MEMBER");
    expect(half.errors ?? []).not.toEqual([]);
    expect(await rosterOf("members")).toContain(lower("heidi"));
    expect(await onDrive("heidi")).toBeNull();
    grant.mockRestore();

    expect((await ok(add("alice", ["heidi"], "MEMBER"))).addMembers).toEqual([
      { address: lower("heidi"), role: "MEMBER", added: false, arrived: false },
    ]);
    expect(await onDrive("heidi")).toBe(level.MEMBER);
  }, 60_000);

  it("doesn't let somebody back in who opens the drive while they are being removed", async () => {
    await ok(add("alice", ["judy"], "MEMBER"));
    await ok(open("judy"));
    // The removal stops where the role is gone and the drive isn't yet.
    let goOn = () => {};
    const gate = new Promise<void>((resolve) => (goOn = resolve));
    const revokePermission = tables.revokePermission.bind(tables);
    const revoke = vi
      .spyOn(tables, "revokePermission")
      .mockImplementation(async (...args) => {
        await gate;
        return revokePermission(...args);
      });
    const removal = remove("alice", "judy");
    await vi.waitFor(
      async () =>
        expect(await rosterOf("members")).not.toContain(lower("judy")),
      { timeout: 10_000 },
    );
    expect(await onDrive("judy")).toBe(level.MEMBER);
    const opening = open("judy");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    goOn();
    await ok(removal);
    revoke.mockRestore();
    expect((await opening).errors ?? []).not.toEqual([]);
    for (const role of ["members", "guests"] as const)
      expect(await rosterOf(role)).not.toContain(lower("judy"));
    expect(await profiles()).not.toContain(lower("judy"));
    expect(await onDrive("judy")).toBeNull();
  }, 60_000);

  it("finishes on a second try when the drive couldn't be taken from somebody who hadn't come, and refuses an address that is gone", async () => {
    await ok(add("alice", ["ivan"], "MEMBER"));
    // Access somebody gave by hand, which the regular sync leaves alone.
    await tables.revokePermission(driveId, lower("ivan"));
    await tables.grantPermission(driveId, lower("ivan"), "WRITE", "by-hand");
    const revoke = vi
      .spyOn(tables, "revokePermission")
      .mockRejectedValue(new Error("injected failure"));
    const half = await remove("alice", "ivan");
    revoke.mockRestore();
    expect(half.errors ?? []).not.toEqual([]);
    expect(await rosterOf("members")).not.toContain(lower("ivan"));
    expect(await onDrive("ivan")).toBe("WRITE");

    await ok(remove("alice", "ivan"));
    expect(await onDrive("ivan")).toBeNull();
    expect(await code(remove("alice", "ivan"))).toBe("MEMBER_NOT_FOUND");
  }, 60_000);

  it("refuses no address, too many, and one that isn't an address, and writes nothing then", async () => {
    expect(await code(add("alice", [], "MEMBER"))).toBe("INVALID_INPUT");
    const many = Array.from(
      { length: ADD_MEMBERS_MAX + 1 },
      (_, n) => `0x${(n + 1).toString(16).padStart(40, "0")}`,
    );
    expect(await code(add("alice", many, "MEMBER"))).toBe("LIMIT_EXCEEDED");
    const before = await rosterOf("members");
    for (const wrong of ["judy.eth", "0x1234", lower("judy").slice(2)])
      expect(await code(add("alice", ["ivan", wrong], "MEMBER"))).toBe(
        "INVALID_INPUT",
      );
    expect(await rosterOf("members")).toEqual(before);
    expect(await onDrive("ivan")).toBeNull();
  }, 60_000);
});
