import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action } from "document-model";
import {
  claimRef,
  hashOf,
  setRef,
  type Incoming,
  type IncomingRow,
} from "../../../processors/webhooks/index.js";
import {
  ALICE,
  PROJECT,
  WORKSPACE,
} from "../../../tests/harness/notifier/world.js";
import {
  webhookWorld,
  type WebhookWorld,
} from "../../../tests/harness/webhooks/index.js";
import type { Project, Yard } from "../bots/yard.js";
import { CarryOut, type Yarded } from "./carry-out.js";

let w: WebhookWorld;
let row: IncomingRow;

beforeEach(async () => {
  w = await webhookWorld();
  row = {
    id: "in-1",
    workspace_id: WORKSPACE,
    name: "Monitor",
    token_hash: "hash",
    secret_sealed: null,
    project_id: PROJECT,
    status_id: null,
    label_ids: "[]",
    assignee: null,
    priority: "NONE",
    paused: false,
    made_by: ALICE,
    created_at: w.clock.now(),
    last_at: null,
    last_result: null,
    in_a_row: 0,
    wrote_at: null,
  };
  await w.tables.insertInto("webhook_incoming").values(row).execute();
});
afterEach(() => w.end());

function runFor(issueState: Record<string, unknown>) {
  const sent: { id: string; actions: Action[] }[] = [];
  const project = {
    id: PROJECT,
    key: "API",
    name: "API",
    restricted: false,
    archivedAt: null,
    statuses: [
      {
        id: "todo",
        name: "Todo",
        category: "UNSTARTED",
        color: "#888",
        isDefault: true,
        closeReason: null,
        collapsedByDefault: false,
      },
      {
        id: "done",
        name: "Done",
        category: "COMPLETED",
        color: "#0a0",
        isDefault: false,
        closeReason: null,
        collapsedByDefault: false,
      },
    ],
    labels: [],
  } as unknown as Project;
  const yard = {
    workspace: {
      id: WORKSPACE,
      slug: "acme",
      name: "Acme",
      driveId: "drive-1",
    },
    projects: [project],
    members: [],
  } as unknown as Yard;
  const ask = vi.fn((_subgraph: string | null, query: string) => {
    if (query.includes("IssueyardDocument"))
      return Promise.resolve({
        document: {
          document: {
            id: w.issueId,
            documentType: "issueyard/issue",
            state: {
              global: { projectId: PROJECT, number: 13, ...issueState },
            },
            lastModifiedAtUtcIso: w.clock.iso(),
          },
        },
      });
    if (query.includes("IssueyardNodes"))
      return Promise.resolve({ n0: { id: w.issueId } });
    return Promise.resolve({});
  });
  const writer = {
    add: vi.fn(),
    execute: vi.fn((id: string, actions: Action[]) => {
      sent.push({ id, actions });
      return Promise.resolve({
        status: "READ_READY" as const,
        result: { actions: actions.map(() => ({ kind: "applied" as const })) },
      });
    }),
  };
  const hook: Incoming = {
    row,
    driveId: "drive-1",
    secret: null,
    closed: null,
  };
  const yarded: Yarded = {
    ctx: {
      driveId: "drive-1",
      types: null,
      readers: [ALICE],
      now: w.clock.nowMs(),
      signal: new AbortController().signal,
      ask,
      names: () => Promise.resolve(new Map()),
      memory: new Map(),
    },
    yard,
    project,
  };
  const carry = new CarryOut(
    hook,
    { ask, writer, signal: new AbortController().signal },
    "{}",
    yarded,
  );
  return { carry, sent };
}

describe("CarryOut on archived or GitHub-tracked issues", () => {
  it("comments without changing status and returns a note for an archived issue", async () => {
    await w.create(ALICE);
    const ref = await claimRef(
      w.tables,
      row.id,
      hashOf("alert-1"),
      w.clock.now(),
    );
    await setRef(w.tables, ref, { issue_id: w.issueId });

    const { carry, sent } = runFor({
      statusId: "todo",
      archivedAt: "2026-12-01T00:00:00.000Z",
    });
    const outcome = await carry.item({
      title: null,
      description: "",
      id: "alert-1",
      state: "solved",
      comment: null,
      priority: null,
      labels: [],
    });
    expect(outcome).toEqual({
      result: "COMMENTED",
      issueId: w.issueId,
      note: "The issue is archived, so its status didn't change.",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].actions.map((a) => a.type)).toEqual(["ADD_COMMENT"]);
    expect(sent[0].actions[0].input).toMatchObject({
      body: "Solved.",
      internal: false,
    });
  });

  it("posts an internal comment without changing status and returns a note for a GitHub-tracked issue", async () => {
    await w.create(ALICE);
    const ref = await claimRef(
      w.tables,
      row.id,
      hashOf("alert-2"),
      w.clock.now(),
    );
    await setRef(w.tables, ref, { issue_id: w.issueId });

    const { carry, sent } = runFor({
      statusId: "done",
      archivedAt: null,
      github: { tracking: "TRACKED" },
    });
    const outcome = await carry.item({
      title: null,
      description: "",
      id: "alert-2",
      state: "open",
      comment: null,
      priority: null,
      labels: [],
    });
    expect(outcome).toEqual({
      result: "COMMENTED",
      issueId: w.issueId,
      note: "The issue is synced with GitHub, so its status didn't change.",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].actions.map((a) => a.type)).toEqual(["ADD_COMMENT"]);
    expect(sent[0].actions[0].input).toMatchObject({
      body: "It happened again.",
      internal: true,
    });
  });
});
