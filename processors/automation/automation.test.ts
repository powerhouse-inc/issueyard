import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { issuePolicy } from "../../document-models/issue/policy.js";
import { ROSTERS } from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  BOT_KEY,
  fixture,
} from "../../tests/harness/operations/fixtures.js";
import { up } from "./processor.js";
import {
  AutomationService,
  type AutomationDB,
  type Documents,
  type IndexLookups,
} from "./service.js";
import { systemClock, type Clock } from "../shared/index.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const workspace = {
  bot: { current: BOT_KEY, former: [] },
  botAddresses: [BOT_ADDRESS.toLowerCase()],
  rosters: ROSTERS,
  agentKeys: [],
};

function setup(
  lookups: Partial<IndexLookups> = {},
  hostKey = BOT_KEY,
  documents: Partial<Documents> = {},
  clock: Clock = systemClock,
) {
  const sent: {
    documentId: string;
    type: string;
    input: Record<string, unknown>;
  }[] = [];
  return {
    sent,
    service: async () => {
      db ??= createTestRelationalDb();
      const store = await db.createNamespace<AutomationDB>("Automation");
      await up(store);
      return new AutomationService(
        store,
        {
          execute: (documentId: string, _branch: string, actions: Action[]) => {
            for (const action of actions)
              sent.push({
                documentId,
                type: action.type,
                input: action.input as Record<string, unknown>,
              });
            return Promise.resolve();
          },
        },
        {
          hostKey,
          workspaceOfProject: () => Promise.resolve("w1"),
          info: () => Promise.resolve(workspace),
        },
        {
          issuesInStatus: () => Promise.resolve([]),
          issuesWithLabel: () => Promise.resolve([]),
          relationsTo: () => Promise.resolve([]),
          childrenOf: () => Promise.resolve([]),
          archiveCandidates: () => Promise.resolve([]),
          issuesInCycle: () => Promise.resolve([]),
          issuesInInitiative: () => Promise.resolve([]),
          ...lookups,
        },
        {
          project: () => Promise.resolve(undefined),
          parentOf: () => Promise.resolve(undefined),
          lastParentChange: () => Promise.resolve(undefined),
          agentWasSet: () => Promise.resolve(false),
          ...documents,
        },
        clock,
      );
    },
  };
}

const memberIssue = (
  policy: { grants: unknown[]; creator?: unknown },
  id = "t1",
) =>
  fixture({
    documentId: id,
    documentType: "issueyard/issue",
    type: "INIT_ISSUE",
    signer: { address: ALICE, appKey: ALICE_KEY },
    state: { projectId: "p1" },
    scopes: { auth: policy, header: { revision: { auth: 0 } } },
  });

describe("automation", () => {
  // AC 04-17
  it("adopts a member's issue born with the template once, before any other auth operation", async () => {
    const { sent, service } = setup();
    const instances = [await service(), await service(), await service()];
    const policy = issuePolicy(ROSTERS, BOT_ADDRESS);
    const created = memberIssue(policy);
    for (const instance of instances) {
      await instance.onOperations([created]);
      await instance.onOperations([created]);
    }
    const grants = policy.grants.filter((grant) => "group" in grant.principal);
    expect(sent.map((s) => s.type)).toEqual(grants.map(() => "SET_GRANT"));
    expect(sent.map((s) => (s.input.grant as { id: string }).id)).toEqual(
      grants.map((g) => g.id),
    );
    expect(new Set(sent.map((s) => s.documentId))).toEqual(new Set(["t1"]));
  });

  it("leaves an off-template issue and a workspace it doesn't own unadopted", async () => {
    const policy = issuePolicy(ROSTERS, BOT_ADDRESS);
    const owner = setup();
    const automation = await owner.service();
    await automation.onOperations([
      memberIssue(
        { grants: policy.grants, creator: { address: ALICE } },
        "creator",
      ),
      memberIssue({ grants: policy.grants.slice(2) }, "fewer"),
    ]);
    expect(owner.sent).toEqual([]);
    const replica = setup({}, "did:key:replica");
    await (await replica.service()).onOperations([memberIssue(policy)]);
    expect(replica.sent).toEqual([]);
  });

  it("moves a deleted status's issues to its replacement and removes a deleted label", async () => {
    const { sent, service } = setup({
      issuesInStatus: () =>
        Promise.resolve([
          { id: "t1", sort_key: "a1" },
          { id: "t2", sort_key: "a2" },
        ]),
      issuesWithLabel: () => Promise.resolve([{ id: "t3" }]),
    });
    const automation = await service();
    const deletion = fixture({
      documentId: "p1",
      documentType: "issueyard/project",
      type: "DELETE_STATUS",
      input: { id: "review", reassignTo: "progress" },
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: { workspaceId: "w1" },
      scopes: { header: { revision: { auth: 3 } } },
    });
    const label = fixture({
      documentId: "p1",
      documentType: "issueyard/project",
      type: "DELETE_LABEL",
      input: { id: "bug" },
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: { workspaceId: "w1" },
      scopes: { header: { revision: { auth: 3 } } },
    });
    await automation.onOperations([deletion, deletion, label]);
    expect(
      sent.map(({ documentId, type, input }) => [
        documentId,
        type,
        input.statusId ?? input.labelId,
        input.reason ?? null,
      ]),
    ).toEqual([
      ["t1", "SET_STATUS", "progress", "STATUS_DELETED"],
      ["t2", "SET_STATUS", "progress", "STATUS_DELETED"],
      ["t3", "REMOVE_LABEL", "bug", null],
    ]);
  });

  it("removes relations to a deleted issue, clears its children's parent", async () => {
    const { sent, service } = setup({
      relationsTo: () =>
        Promise.resolve([{ issue_id: "t2", id: "r1", project_id: "p1" }]),
      childrenOf: () => Promise.resolve([{ id: "t3", project_id: "p1" }]),
    });
    const deleted = fixture({
      documentId: "t1",
      documentType: "issueyard/issue",
      type: "DELETE_DOCUMENT",
      scope: "document",
      input: { documentId: "t1" },
    });
    const automation = await service();
    await automation.onOperations([deleted, deleted]);
    expect(
      sent.map(({ documentId, type, input }) => [
        documentId,
        type,
        input.id ?? input.parentId,
      ]),
    ).toEqual([
      ["t2", "REMOVE_RELATION", "r1"],
      ["t3", "SET_PARENT", null],
    ]);
  });

  describe("completeParentWhenChildrenDone", () => {
    const statuses = [
      { id: "todo", category: "UNSTARTED", isDefault: true },
      { id: "doing", category: "STARTED", isDefault: true },
      { id: "done", category: "COMPLETED", isDefault: true },
      { id: "canceled", category: "CANCELED", isDefault: true },
    ];
    const prProject = (overrides = {}) => ({
      statuses,
      deletedStatuses: [],
      prOpenedStatusId: null,
      prMergedStatusId: null,
      closeChildrenWhenParentCloses: false,
      completeParentWhenChildrenDone: true,
      ...overrides,
    });
    const setStatusOp = (
      documentId: string,
      statusId: string,
      parentId: string | null,
      reason?: string,
    ) =>
      fixture({
        documentId,
        documentType: "issueyard/issue",
        type: "SET_STATUS",
        input: { statusId, ...(reason ? { reason } : {}) },
        signer: { address: ALICE, appKey: ALICE_KEY },
        state: { projectId: "p1", statusId, parentId },
        scopes: { header: { revision: { auth: 10 } } },
      });

    it("completes the parent with CHILDREN_DONE when all children are completed or canceled and at least one is completed", async () => {
      const issues: Record<
        string,
        { statusId: string; archivedAt?: string | null; github?: unknown }
      > = {
        parent: { statusId: "doing" },
        c1: { statusId: "done" },
        c2: { statusId: "canceled" },
      };
      const { sent, service } = setup(
        {
          childrenOf: (id) =>
            Promise.resolve(
              id === "parent"
                ? [
                    { id: "c1", project_id: "p1" },
                    { id: "c2", project_id: "p1" },
                  ]
                : [],
            ),
        },
        BOT_KEY,
        {
          prProject: () => Promise.resolve(prProject()),
          issue: (id) =>
            Promise.resolve(issues[id] && { projectId: "p1", ...issues[id] }),
          statusOf: (id) => Promise.resolve(issues[id]?.statusId),
        },
      );
      const automation = await service();
      const op = setStatusOp("c2", "canceled", "parent");
      await automation.onOperations([op, op]);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        documentId: "parent",
        type: "SET_STATUS",
        input: { statusId: "done", reason: "CHILDREN_DONE" },
      });
    });

    it("does not complete the parent when all children are canceled, an open child remains, or parent is archived/closed/GitHub-tracked", async () => {
      const issues: Record<
        string,
        { statusId: string; archivedAt?: string | null; github?: unknown }
      > = {
        pAllCanceled: { statusId: "doing" },
        cOnlyCanceled: { statusId: "canceled" },
        pOpenChild: { statusId: "doing" },
        cDone: { statusId: "done" },
        cOpen: { statusId: "todo" },
        pArchived: { statusId: "doing", archivedAt: "2026-01-01T00:00:00Z" },
        pClosed: { statusId: "done" },
        pGithub: { statusId: "doing", github: { number: 1 } },
      };
      const children: Record<string, string[]> = {
        pAllCanceled: ["cOnlyCanceled"],
        pOpenChild: ["cDone", "cOpen"],
        pArchived: ["cDone"],
        pClosed: ["cDone"],
        pGithub: ["cDone"],
      };
      const { sent, service } = setup(
        {
          childrenOf: (id) =>
            Promise.resolve(
              (children[id] ?? []).map((cid) => ({
                id: cid,
                project_id: "p1",
              })),
            ),
        },
        BOT_KEY,
        {
          prProject: () => Promise.resolve(prProject()),
          issue: (id) =>
            Promise.resolve(issues[id] && { projectId: "p1", ...issues[id] }),
          statusOf: (id) => Promise.resolve(issues[id]?.statusId),
        },
      );
      const automation = await service();
      await automation.onOperations([
        setStatusOp("cOnlyCanceled", "canceled", "pAllCanceled"),
        setStatusOp("cDone", "done", "pOpenChild"),
        setStatusOp("cDone", "done", "pArchived"),
        setStatusOp("cDone", "done", "pClosed"),
        setStatusOp("cDone", "done", "pGithub"),
        setStatusOp("cDone", "todo", "pClosed"), // reopening a child doesn't reopen parent
      ]);
      expect(sent).toEqual([]);
    });

    it("leaves an issue of another project alone, whichever side wrote its id", async () => {
      const issues: Record<string, { projectId: string; statusId: string }> = {
        foreignParent: { projectId: "p2", statusId: "doing" },
        parent: { projectId: "p1", statusId: "doing" },
        mine: { projectId: "p1", statusId: "done" },
        foreignChild: { projectId: "p2", statusId: "todo" },
      };
      const { sent, service } = setup(
        {
          childrenOf: (id) =>
            Promise.resolve(
              id === "parent"
                ? [
                    { id: "mine", project_id: "p1" },
                    { id: "foreignChild", project_id: "p2" },
                  ]
                : [],
            ),
        },
        BOT_KEY,
        {
          prProject: () =>
            Promise.resolve(prProject({ closeChildrenWhenParentCloses: true })),
          issue: (id) => Promise.resolve(issues[id]),
          statusOf: (id) => Promise.resolve(issues[id]?.statusId),
        },
      );
      const automation = await service();
      await automation.onOperations([
        setStatusOp("mine", "done", "foreignParent"),
        setStatusOp("mine", "done", "parent"),
        setStatusOp("parent", "done", null),
      ]);
      expect(sent.map((s) => [s.documentId, s.input.reason])).toEqual([
        ["parent", "CHILDREN_DONE"],
      ]);
    });

    it("cascades to depth 2 parent and does not fight closeChildrenWhenParentCloses", async () => {
      const issues: Record<string, { statusId: string }> = {
        gp: { statusId: "doing" },
        parent: { statusId: "doing" },
        child: { statusId: "done" },
      };
      const { sent, service } = setup(
        {
          childrenOf: (id) =>
            Promise.resolve(
              id === "gp"
                ? [{ id: "parent", project_id: "p1" }]
                : id === "parent"
                  ? [{ id: "child", project_id: "p1" }]
                  : [],
            ),
        },
        BOT_KEY,
        {
          prProject: () =>
            Promise.resolve(prProject({ closeChildrenWhenParentCloses: true })),
          issue: (id) =>
            Promise.resolve(issues[id] && { projectId: "p1", ...issues[id] }),
          statusOf: (id) => Promise.resolve(issues[id]?.statusId),
        },
      );
      const automation = await service();
      await automation.onOperations([setStatusOp("child", "done", "parent")]);
      expect(
        sent.map((s) => [s.documentId, s.input.statusId, s.input.reason]),
      ).toEqual([["parent", "done", "CHILDREN_DONE"]]);
      // Simulate the reactor applying parent's SET_STATUS: gp completes, child is not touched again
      issues.parent.statusId = "done";
      await automation.onOperations([
        setStatusOp("parent", "done", "gp", "CHILDREN_DONE"),
      ]);
      expect(
        sent.map((s) => [s.documentId, s.input.statusId, s.input.reason]),
      ).toEqual([
        ["parent", "done", "CHILDREN_DONE"],
        ["gp", "done", "CHILDREN_DONE"],
      ]);
    });
  });
});
