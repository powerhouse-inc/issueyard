// What must hold however a change is carried out and whatever a model passes
// in, against an in-process Switchboard as in bots.test.ts.
import { generateId, type Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../../document-models/issue/index.js";
import { Project } from "../../../document-models/project/index.js";
import type {
  IssueState,
  ProjectState,
  WorkspaceState,
} from "../../../processors/agent-gateway/index.js";
import {
  allow,
  botContext,
  carryOut,
  changeAs,
  look,
  lyingIn,
  offerHere,
  propose,
} from "../../../tests/harness/assistants/index.js";
import type { TestIdentity } from "../../../tests/harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../../../tests/harness/tracker/index.js";
import { onceHeader } from "../admin.js";
import type { Values } from "./agreement.js";

let tracker: Tracker;
let workspace: TrackerWorkspace;
let alice: TestIdentity;
let bob: TestIdentity;
let secret: string;
let secretDrive: string;

const ALICE = { asker: "Alice", decided: "Alice" };
const at = () => new Date().toISOString();

async function stateOf<T>(id: string): Promise<T> {
  const document = await tracker.switchboard.client.read.get(id);
  return (document.state as unknown as { global: T }).global;
}

async function run(id: string, ...actions: Action[]) {
  const { write } = tracker.switchboard.client;
  await (
    await write.execute(id, "main", actions)
  ).readable;
}

const ctxFor = () =>
  botContext(tracker, {
    driveId: workspace.driveId,
    readers: [alice, bob],
    names: { [alice.address]: "Alice", [bob.address]: "Bob" },
  });

async function done(name: string, args: Values, changeId = generateId()) {
  const ctx = ctxFor();
  const plan = await propose(ctx, name, args);
  const answer = await allow(tracker, ctx, name, args, plan, changeId, ALICE);
  return { plan, answer, id: answer.documents[0]?.id };
}

const lineOf = (
  { lines }: { lines: { label: string; after: string }[] },
  label: string,
) => lines.find((one) => one.label === label)?.after;

const projectsNow = async () =>
  (await stateOf<WorkspaceState>(workspace.workspaceId)).projects;

const documentsNow = async () =>
  (await lyingIn(tracker, workspace.driveId)).size;

/** `createProject` in Alice's name, as a bot asks for it. */
const create = (input: Values) =>
  changeAs(tracker, alice.address.toLowerCase())(
    "issueyard",
    "mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId key } }",
    { input: { workspaceId: workspace.workspaceId, ...input } },
  ) as Promise<{ createProject: { projectId: string; key: string } }>;

const refusalOf = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (error: Error) => error,
  );

beforeAll(async () => {
  tracker = await startTracker();
  [alice, bob] = await Promise.all(
    ["alice", "bob"].map((name) => tracker.identity(name)),
  );
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.addMember(workspace, bob, "members");
  await tracker.createProject(alice, workspace, "BIL");
  const made = await tracker.call<{
    createProject: { projectId: string; driveId: string };
  }>(
    `mutation ($workspaceId: PHID!) {
      createProject(input: { workspaceId: $workspaceId, key: "SEC", name: "Takeover", restricted: true }) { projectId driveId }
    }`,
    { workspaceId: workspace.workspaceId },
    alice,
  );
  ({ projectId: secret, driveId: secretDrive } = made.data!.createProject);
  await done("issueyard_update_project", {
    project: "BIL",
    turn_on: ["cycles"],
    add_statuses: [{ name: "Waiting", category: "started" }],
  });
  await done("issueyard_add_project", { name: "Target", key: "TGT" });
}, 240_000);

afterAll(async () => {
  await tracker?.stop();
}, 30_000);

describe("asking for a project once", () => {
  const once = (id = generateId()) => ({ id, at: at(), client: "99.0.0" });

  it("is refused for other content under the same id", async () => {
    const same = once();
    const { createProject: made } = await create({
      key: "ONCE",
      name: "Once",
      once: same,
    });
    const again = await create({ key: "ONCE", name: "Once", once: same });
    expect(again.createProject).toEqual(made);
    await expect(
      create({ key: "OTHER", name: "Other", once: same }),
    ).rejects.toThrow("Another project");
    expect((await projectsNow()).some(({ key }) => key === "OTHER")).toBe(
      false,
    );
  });

  it("goes on only with what the same request left", async () => {
    const { read, write } = tracker.switchboard.client;
    const same = once();
    const left = onceHeader(
      await read.newDocument("issueyard/project", { name: "Left" }),
      same,
      ["project", workspace.workspaceId, alice.address.toLowerCase()],
    );
    const added = await write.drives.addFile(workspace.driveId, left);
    await added.readable;
    const { projectDefaults } =
      await import("../../../document-models/project/defaults.js");
    await run(
      added.documentId,
      Project.actions.initProject({
        workspaceId: workspace.workspaceId,
        key: "LEFT",
        name: "Left",
        restricted: false,
        ...projectDefaults((status) => status),
        at: at(),
      }),
    );
    await expect(
      create({ key: "RIGHT", name: "Right", once: same }),
    ).rejects.toThrow("Another project");
    // And it didn't keep that key for itself.
    await create({ key: "RIGHT", name: "Right", once: once() });
    const { createProject } = await create({
      key: "LEFT",
      name: "Left",
      once: same,
    });
    expect(createProject.projectId).toBe(added.documentId);
  });

  it("works again after an attempt that was undone, and keeps no key", async () => {
    const { read, write } = tracker.switchboard.client;
    const same = once();
    // As `createProject` leaves it when it fails after its first step.
    const undone = onceHeader(
      await read.newDocument("issueyard/project", { name: "Undone" }),
      same,
      ["project", workspace.workspaceId, alice.address.toLowerCase()],
    );
    const added = await write.drives.addFile(workspace.driveId, undone);
    await added.readable;
    await (
      await write.deleteDocument(added.documentId)
    ).readable;
    const { createProject } = await create({
      key: "UNDO",
      name: "Undone",
      once: same,
    });
    expect((await stateOf<ProjectState>(createProject.projectId)).key).toBe(
      "UNDO",
    );
  }, 60_000);

  it("lets nobody outside say their version there", async () => {
    const response = await fetch(
      `${tracker.switchboard.url}/graphql/issueyard`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await alice.bearerToken()}`,
        },
        body: JSON.stringify({
          query:
            "mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }",
          variables: {
            input: {
              workspaceId: workspace.workspaceId,
              key: "OUT",
              name: "Outside",
              once: once(),
            },
          },
        }),
      },
    );
    expect(await response.text()).toContain("Update the app");
  });
});

