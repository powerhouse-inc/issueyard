// Issueyard's own client (`ui/lib/server-client.ts`) against a real
// Switchboard, set up as a hosted environment runs it: what the person signs
// reaches it as theirs, and what they may not read stays out of the rest.
import { afterAll, beforeAll, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import { trustedTeam } from "../../scripts/trusted-team.ts";
import {
  HeldDocuments,
  type ServerReads,
} from "../../ui/lib/held-documents.js";
import { serverClient, type ServerClient } from "../../ui/lib/server-client.js";
import type { IssueDocument } from "../../ui/lib/workspace.js";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import {
  projectFeatureFlags,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";

let renown: RenownDouble;
let switchboard: TestSwitchboard;
let alice: TestIdentity;
let bob: TestIdentity;
const clients: ServerClient[] = [];

function clientOf(person: TestIdentity): ServerClient {
  const client = serverClient({
    server: switchboard.url,
    person: person.address,
    enforcesPolicies: () => Promise.resolve(false),
    driveType: () => undefined,
    connection: {
      signedIn: () => person.address,
      signer: person.signer,
      tokenProvider: () => person.bearerToken(),
    },
  });
  clients.push(client);
  return client;
}

async function send<T>(
  endpoint: string,
  query: string,
  variables: object,
  caller: TestIdentity,
): Promise<T> {
  const response = await fetch(`${switchboard.url}/graphql${endpoint}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await caller.bearerToken()}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const { data, errors } = (await response.json()) as {
    data: T;
    errors?: unknown[];
  };
  expect(errors ?? []).toEqual([]);
  return data;
}

/** A drive as Connect makes one: the person who creates it owns it. */
async function newDrive(caller: TestIdentity, type: string): Promise<string> {
  const { createEmptyDocument } = await send<{
    createEmptyDocument: { id: string };
  }>(
    "",
    `mutation ($type: String!) { createEmptyDocument(documentType: $type) { id } }`,
    { type },
    caller,
  );
  return createEmptyDocument.id;
}

async function newIssue(client: ServerClient, driveId: string, title: string) {
  const draft = await client.read.newDocument("issueyard/issue");
  draft.header.name = title;
  const added = await client.write.drives.addFile(driveId, draft);
  await client.write.execute(added.documentId, "main", [
    Issue.actions.initIssue({
      projectId: "project-1",
      title,
      description: "",
      revisionId: "rev-1",
      statusId: "todo",
      sortKey: "a0",
      priority: "NONE",
      source: "NATIVE",
      at: new Date().toISOString(),
    }),
  ]);
  return added.documentId;
}

const listed = async (client: ServerClient, driveId: string) =>
  (await client.filesOf(driveId)).map((file) => file.id);

beforeAll(async () => {
  renown = await RenownDouble.start();
  [alice, bob] = await Promise.all(
    ["alice", "bob"].map((name) => renown.identity(name, "user")),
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
  for (const client of clients) client.end();
  await switchboard?.stop();
  await renown?.stop();
});

it.each(["powerhouse/document-drive", "powerhouse/reactor-drive"])(
  "makes an issue in a %s, signed by the person at each step",
  async (type) => {
    const driveId = await newDrive(alice, type);
    const client = clientOf(alice);
    const id = await newIssue(client, driveId, "Fix the login");
    expect(await listed(client, driveId)).toEqual([id]);

    const held = (await client.get(id)) as IssueDocument;
    expect(held.state.global).toMatchObject({
      title: "Fix the login",
      createdBy: { address: alice.address },
    });
    // On the server, as anybody else would read it.
    for (const document of [id, driveId]) {
      const { results } = await switchboard.client.read.getOperations(document);
      const signers = results
        .filter(
          ({ action }) => action.type !== "CREATE_DOCUMENT" || document === id,
        )
        .filter(
          ({ action }) => action.type !== "UPGRADE_DOCUMENT" || document === id,
        )
        .map(({ action }) => action.context?.signer);
      expect(signers.length).toBeGreaterThan(0);
      for (const signer of signers) {
        expect(signer?.user.address.toLowerCase()).toBe(alice.address);
        expect(signer?.signatures.length).toBeGreaterThan(0);
      }
    }
  },
  60_000,
);

it("reads the others when the server withholds one", async () => {
  const mine = await newDrive(alice, "powerhouse/document-drive");
  const theirs = await newDrive(bob, "powerhouse/document-drive");
  const id = await newIssue(clientOf(alice), mine, "Mine");
  const hidden = await newIssue(clientOf(bob), theirs, "Theirs");
  const both = new HeldDocuments(
    clientOf(alice) as ServerReads,
    () => () => undefined,
  );
  const here = await both.present([hidden, id]);
  expect(here.map((document) => document.header.id)).toEqual([id]);
}, 60_000);

it("refuses a change the person may not make, and says so", async () => {
  const theirs = await newDrive(bob, "powerhouse/document-drive");
  const id = await newIssue(clientOf(bob), theirs, "Theirs");
  await expect(
    clientOf(alice).write.execute(id, "main", [
      Issue.actions.setTitle({ title: "Mine", at: new Date().toISOString() }),
    ]),
  ).rejects.toThrow();
}, 60_000);
