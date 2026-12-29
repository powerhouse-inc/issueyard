import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it } from "vitest";
import { IssueIndex, type DB } from "../../processors/issue-index/index.js";
import {
  deleteWorkspaceDocument,
  randomIds,
  type AdminContext,
  type WorkspaceState,
} from "./admin.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const OWNER = "0x1111111111111111111111111111111111111111";
const MEMBER_IN = "0x2222222222222222222222222222222222222222";
const MEMBER_OUT = "0x3333333333333333333333333333333333333333";

const WORKSPACE_ID = "ws-1";
const WS_DRIVE = "drive-ws";
const RESTRICTED_DRIVE = "drive-restricted";
const RESTRICTED_ROSTER = "roster-restricted";
const OTHER_DRIVE = "drive-other";

const workspaceState: WorkspaceState = {
  name: "Acme",
  slug: "acme",
  rosters: {
    owners: "r-owners",
    admins: "r-admins",
    members: "r-members",
    guests: "r-guests",
    bots: "r-bots",
  },
  switchboard: { address: null, appKey: "did:key:bot", url: null },
  members: [],
  projects: [
    {
      id: "p-public",
      projectId: "p-public",
      key: "PUB",
      driveId: WS_DRIVE,
      restricted: false,
      rosterId: null,
    },
    {
      id: "p-secret",
      projectId: "p-secret",
      key: null,
      driveId: RESTRICTED_DRIVE,
      restricted: true,
      rosterId: RESTRICTED_ROSTER,
    },
  ],
  agents: [],
  githubConnections: [],
};

async function makeContext(options: {
  caller: string;
  docs: Record<
    string,
    { type: string; driveId: string; global: Record<string, unknown> }
  >;
  alreadyDeleted?: Set<string>;
}) {
  db ??= createTestRelationalDb();
  const index = await db.createNamespace<DB>(IssueIndex.getNamespace("d"));
  const processor = new IssueIndex(
    IssueIndex.getNamespace("d"),
    {},
    index,
    "d",
  );
  await processor.initAndUpgrade();

  const rosters: Record<string, string[]> = {
    "r-owners": [OWNER],
    "r-admins": [],
    "r-members": [MEMBER_IN, MEMBER_OUT],
    "r-guests": [],
    "r-bots": [],
    [RESTRICTED_ROSTER]: [OWNER, MEMBER_IN],
  };

  const removedNodes: { driveId: string; documentId: string }[] = [];
  const deletedDocs: string[] = [];

  const getDoc = (id: string) => {
    if (id === WORKSPACE_ID) {
      return Promise.resolve({
        header: { id: WORKSPACE_ID, documentType: "issueyard/workspace" },
        state: { global: workspaceState },
      });
    }
    if (id in rosters) {
      return Promise.resolve({
        header: { id, documentType: "powerhouse/reactor-group" },
        state: {
          global: {
            members: rosters[id].map((address) => ({ address })),
          },
        },
      });
    }
    const doc = options.docs[id];
    if (!doc) return Promise.reject(new Error("not found"));
    return Promise.resolve({
      header: { id, documentType: doc.type },
      state: { global: doc.global },
    });
  };

  const getParent = (id: string) => {
    const driveId = id === WORKSPACE_ID ? WS_DRIVE : options.docs[id]?.driveId;
    return Promise.resolve({
      results: driveId
        ? [{ sourceId: driveId, relationshipType: "drive/child" }]
        : [],
    });
  };

  const read = {
    get: getDoc,
    getOperations: (rosterId: string) =>
      Promise.resolve({
        results: (rosters[rosterId] ?? []).map((address, index) => ({
          index,
          timestampUtcMs: "2026-12-01T00:00:00.000Z",
          action: {
            type: "ADD_MEMBER",
            input: { address },
            context: { signer: { app: { key: "did:key:bot" } } },
          },
        })),
        nextCursor: null,
      }),
    getIncomingRelationshipEdges: getParent,
  };

  const write = {
    drives: {
      removeNode: (driveId: string, documentId: string) => {
        removedNodes.push({ driveId, documentId });
        return Promise.resolve({ readable: Promise.resolve() });
      },
    },
    deleteDocument: (documentId: string) => {
      if (options.alreadyDeleted?.has(documentId)) {
        return Promise.reject(new Error(`Document ${documentId} was deleted`));
      }
      deletedDocs.push(documentId);
      return Promise.resolve({ readable: Promise.resolve() });
    },
  };

  const context: AdminContext = {
    caller: options.caller,
    clients: { read, write } as unknown as AdminContext["clients"],
    botRead: read as unknown as AdminContext["botRead"],
    permissions: undefined,
    index,
    host: { key: "did:key:bot", address: null },
    url: "http://localhost:4000",
    allowedAccounts: [],
    now: () => new Date("2026-12-01T00:00:00.000Z"),
    ids: randomIds,
  };

  return { context, index, removedNodes, deletedDocs };
}

describe("deleteWorkspaceDocument (restricted projects & plans)", () => {
  it("deletes an issue and its plans in a restricted project from the restricted drive", async () => {
    const { context, index, removedNodes, deletedDocs } = await makeContext({
      caller: OWNER,
      docs: {
        "issue-r1": {
          type: "issueyard/issue",
          driveId: RESTRICTED_DRIVE,
          global: {
            createdBy: { address: MEMBER_IN },
            plans: [{ planId: "plan-from-state", number: 2, deletedAt: null }],
          },
        },
        "plan-r1": {
          type: "issueyard/plan",
          driveId: RESTRICTED_DRIVE,
          global: { issueId: "issue-r1" },
        },
        "plan-from-state": {
          type: "issueyard/plan",
          driveId: RESTRICTED_DRIVE,
          global: { issueId: "issue-r1" },
        },
      },
    });
    await index
      .insertInto("plans")
      .values({
        id: "plan-r1",
        drive_id: RESTRICTED_DRIVE,
        issue_id: "issue-r1",
        number: 1,
        title: "Plan 1",
        review_status: "READY",
        status: "ACTIVE",
        revision: 1,
        open_comment_count: 0,
        updated_at: new Date(),
        head_operation_index: 1,
        filled_head: null,
      })
      .execute();

    const ok = await deleteWorkspaceDocument(context, {
      workspaceId: WORKSPACE_ID,
      documentId: "issue-r1",
    });
    expect(ok).toBe(true);
    expect(removedNodes).toEqual([
      { driveId: RESTRICTED_DRIVE, documentId: "issue-r1" },
      { driveId: RESTRICTED_DRIVE, documentId: "plan-r1" },
      { driveId: RESTRICTED_DRIVE, documentId: "plan-from-state" },
    ]);
    expect(deletedDocs).toEqual(["issue-r1", "plan-r1", "plan-from-state"]);
  });

  it("allows a member in the restricted project's roster to delete their own issue, and rejects a member outside the roster with NOT_FOUND", async () => {
    const outside = await makeContext({
      caller: MEMBER_OUT,
      docs: {
        "issue-r2": {
          type: "issueyard/issue",
          driveId: RESTRICTED_DRIVE,
          global: { createdBy: { address: MEMBER_OUT } },
        },
      },
    });
    await expect(
      deleteWorkspaceDocument(outside.context, {
        workspaceId: WORKSPACE_ID,
        documentId: "issue-r2",
      }),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
    expect(outside.deletedDocs).toEqual([]);

    const inside = await makeContext({
      caller: MEMBER_IN,
      docs: {
        "issue-r3": {
          type: "issueyard/issue",
          driveId: RESTRICTED_DRIVE,
          global: { createdBy: { address: MEMBER_IN } },
        },
      },
    });
    expect(
      await deleteWorkspaceDocument(inside.context, {
        workspaceId: WORKSPACE_ID,
        documentId: "issue-r3",
      }),
    ).toBe(true);
    expect(inside.removedNodes).toEqual([
      { driveId: RESTRICTED_DRIVE, documentId: "issue-r3" },
    ]);
  });

  it("deletes only the issue's own plans, whatever ids the issue lists", async () => {
    const plan = (driveId: string, issueId: string) => ({
      type: "issueyard/plan",
      driveId,
      global: { issueId },
    });
    const { context, deletedDocs } = await makeContext({
      caller: MEMBER_IN,
      docs: {
        "issue-mine": {
          type: "issueyard/issue",
          driveId: WS_DRIVE,
          global: {
            createdBy: { address: MEMBER_IN },
            plans: [
              { planId: "plan-mine" },
              { planId: "plan-of-another-issue" },
              { planId: "plan-in-another-drive" },
              { planId: "issue-of-somebody" },
              { planId: WORKSPACE_ID },
              { planId: "nowhere" },
            ],
          },
        },
        "plan-mine": plan(WS_DRIVE, "issue-mine"),
        "plan-of-another-issue": plan(WS_DRIVE, "issue-of-somebody"),
        "plan-in-another-drive": plan(OTHER_DRIVE, "issue-mine"),
        "issue-of-somebody": {
          type: "issueyard/issue",
          driveId: WS_DRIVE,
          global: { createdBy: { address: OWNER } },
        },
      },
    });
    await deleteWorkspaceDocument(context, {
      workspaceId: WORKSPACE_ID,
      documentId: "issue-mine",
    });
    expect(deletedDocs).toEqual(["issue-mine", "plan-mine"]);
  });

  it("rejects documents from unrelated drives and tolerates already-deleted plans", async () => {
    const { context, index, deletedDocs } = await makeContext({
      caller: OWNER,
      docs: {
        "doc-foreign": {
          type: "issueyard/issue",
          driveId: OTHER_DRIVE,
          global: {},
        },
        "issue-ws": {
          type: "issueyard/issue",
          driveId: WS_DRIVE,
          global: {},
        },
        "plan-gone": {
          type: "issueyard/plan",
          driveId: WS_DRIVE,
          global: { issueId: "issue-ws" },
        },
      },
      alreadyDeleted: new Set(["plan-gone"]),
    });
    await expect(
      deleteWorkspaceDocument(context, {
        workspaceId: WORKSPACE_ID,
        documentId: "doc-foreign",
      }),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });

    await index
      .insertInto("plans")
      .values({
        id: "plan-gone",
        drive_id: WS_DRIVE,
        issue_id: "issue-ws",
        number: 1,
        title: "Already gone",
        review_status: "DRAFT",
        status: "ACTIVE",
        revision: 1,
        open_comment_count: 0,
        updated_at: new Date(),
        head_operation_index: 1,
        filled_head: null,
      })
      .execute();
    expect(
      await deleteWorkspaceDocument(context, {
        workspaceId: WORKSPACE_ID,
        documentId: "issue-ws",
      }),
    ).toBe(true);
    expect(deletedDocs).toEqual(["issue-ws"]);
  });
});
