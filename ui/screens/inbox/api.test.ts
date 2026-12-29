import { describe, expect, it, vi } from "vitest";
import { IndexApiError } from "../../lib/index-api.js";
import { graphqlInboxApi } from "./api.js";
import { groupsOf, wakesAt } from "./groups.js";
import { INBOX_OPERATIONS } from "./operations.js";
import { item } from "./testing/fake-inbox-api.js";

const socket = { origin: "http://x", token: () => Promise.resolve(undefined) };

describe("the inbox client", () => {
  // AC 11-32
  it("still lists and opens items at an owner that can't group yet", async () => {
    const send = vi.fn((query: string) => {
      if (query === INBOX_OPERATIONS.inboxGrouped)
        throw new IndexApiError(
          "GRAPHQL_VALIDATION_FAILED",
          'Unknown argument "grouped" on field "Query.inbox".',
        );
      if (query === INBOX_OPERATIONS.inboxGroup)
        throw new IndexApiError(
          "GRAPHQL_VALIDATION_FAILED",
          'Cannot query field "inboxGroup" on type "Query". Did you mean "inboxCount"?',
        );
      return Promise.resolve(
        query === INBOX_OPERATIONS.inbox
          ? { inbox: { rows: [item()], endCursor: null, hasMore: false } }
          : { inboxItem: item() },
      );
    });
    const api = graphqlInboxApi(send as never, socket);
    const page = await api.inbox({ workspaceId: "w", grouped: true });
    expect(page.rows).toHaveLength(1);
    expect(await api.group("w", "n1")).toHaveLength(1);
  });

  it("passes on any other failure", async () => {
    const send = vi.fn(() =>
      Promise.reject(new IndexApiError("NETWORK", "down")),
    );
    const api = graphqlInboxApi(send, socket);
    await expect(
      api.inbox({ workspaceId: "w", grouped: true }),
    ).rejects.toMatchObject({ code: "NETWORK" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends more than 500 ids in parts and adds up what changed", async () => {
    const send = vi.fn((_: string, variables: { ids: string[] }) =>
      Promise.resolve({ setNotificationsRead: variables.ids.length }),
    );
    const api = graphqlInboxApi(send as never, socket);
    const ids = Array.from({ length: 1001 }, (_, i) => `n${i}`);
    expect(await api.setRead("w", ids, true)).toBe(1001);
    expect(send.mock.calls.map(([, v]) => v.ids.length)).toEqual([500, 500, 1]);
  });
});

describe("the groups", () => {
  // AC 11-32
  it("puts items of one issue, repository or document together and leaves the rest alone", () => {
    const none = { issueId: null, issueKey: null };
    const groups = groupsOf([
      item({ id: "a" }),
      item({ id: "r1", ...none, payload: { repositoryId: "r" } }),
      item({ id: "b", planId: "p", type: "PLAN_READY" }),
      item({ id: "d1", ...none, payload: { documentId: "d" } }),
      item({ id: "r2", ...none, payload: { repositoryId: "r" } }),
      item({ id: "d2", payload: { documentId: "d" } }),
      item({ id: "x", ...none }),
      item({ id: "y", ...none }),
    ]);
    expect(groups.map((g) => g.items.map((x) => x.id))).toEqual([
      ["a", "b", "d2"],
      ["r1", "r2"],
      ["d1"],
      ["x"],
      ["y"],
    ]);
  });

  it("is snoozed only while every item is, until the first one wakes", () => {
    const now = new Date("2026-12-01T10:00:00.000Z");
    const until = (id: string, snoozedUntil: string | null) =>
      item({ id, snoozedUntil });
    const [both] = groupsOf([
      until("a", "2026-12-03T09:00:00.000Z"),
      until("b", "2026-12-02T09:00:00.000Z"),
    ]);
    expect(wakesAt(both, now)?.toISOString()).toBe("2026-12-02T09:00:00.000Z");
    const [one] = groupsOf([
      until("a", "2026-12-03T09:00:00.000Z"),
      until("b", null),
    ]);
    expect(wakesAt(one, now)).toBeNull();
  });
});
