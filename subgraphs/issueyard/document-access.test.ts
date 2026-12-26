import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DocumentAccess,
  limitedOperations,
  type DocumentTables,
  type People,
} from "./document-access.js";

const people = (given: Partial<Record<keyof People, string[]>>): People => ({
  owners: new Set(given.owners ?? ["0xo"]),
  admins: new Set(given.admins ?? []),
  members: new Set(given.members ?? ["0xm"]),
  guests: new Set(given.guests ?? []),
});

function tables() {
  const operations = new Map<string, Set<string>>();
  const owners = new Map<string, string>([["i1", "0xm"]]);
  const levels = new Map<string, "READ" | "WRITE" | "ADMIN">([
    ["i1 0xm", "ADMIN"],
  ]);
  const rows = (id: string, operation: string) => {
    const key = `${id} ${operation}`;
    if (!operations.has(key)) operations.set(key, new Set());
    return operations.get(key)!;
  };
  const fake = {
    getOperationUserPermissions: vi.fn((id: string, operation: string) =>
      Promise.resolve(
        [...rows(id, operation)].map((userAddress) => ({ userAddress })),
      ),
    ),
    grantOperationPermission: (id: string, operation: string, who: string) =>
      Promise.resolve(rows(id, operation).add(who)),
    revokeOperationPermission: (id: string, operation: string, who: string) =>
      Promise.resolve(void rows(id, operation).delete(who)),
    getDocumentOwner: (id: string) => Promise.resolve(owners.get(id) ?? null),
    setDocumentOwner: (id: string, who: string) =>
      Promise.resolve(void owners.set(id, who)),
    getUserPermission: (id: string, who: string) =>
      Promise.resolve(levels.get(`${id} ${who}`) ?? null),
    revokePermission: (id: string, who: string) =>
      Promise.resolve(void levels.delete(`${id} ${who}`)),
  };
  return { fake, rows, owners, levels };
}

describe("the operations roles limit", () => {
  it("names guests for comments, and only admins and owners for settings", () => {
    const who = people({ admins: ["0xa"], guests: ["0xg"] });
    const issue = limitedOperations("issueyard/issue", who, "host");
    expect(issue.get("ADD_COMMENT")).toEqual(
      new Set(["0xo", "0xa", "0xm", "0xg"]),
    );
    expect(issue.get("REDACT_COMMENT")).toEqual(new Set(["0xo", "0xa"]));
    expect(issue.has("SET_TITLE")).toBe(false);
    const project = limitedOperations("issueyard/project", who, "host");
    expect(project.get("SET_PROJECT_DETAILS")).toEqual(new Set(["0xo", "0xa"]));
    expect(project.get("INIT_PROJECT")).toEqual(new Set(["host"]));
  });

  it("limits no comments while there are no guests", () => {
    expect(
      limitedOperations("issueyard/issue", people({}), "host").has(
        "ADD_COMMENT",
      ),
    ).toBe(false);
  });
});

describe("keeping the tables in step", () => {
  let world: ReturnType<typeof tables>;
  let access: DocumentAccess;
  const issue = [{ id: "i1", type: "issueyard/issue" }];
  beforeEach(() => {
    world = tables();
    access = new DocumentAccess(
      world.fake as unknown as DocumentTables,
      "host",
    );
  });

  it("takes a document's special rights from whoever made it", async () => {
    await access.sync(issue, people({}));
    expect(world.owners.get("i1")).toBe("host");
    expect(world.levels.size).toBe(0);
  });

  it("follows a guest who comes and goes, and opens comments again after the last", async () => {
    await access.sync(issue, people({ guests: ["0xg"] }));
    expect(world.rows("i1", "ADD_COMMENT")).toEqual(
      new Set(["0xo", "0xm", "0xg"]),
    );
    await access.sync(issue, people({}));
    expect(world.rows("i1", "ADD_COMMENT").size).toBe(0);
  });

  it("passes the drive to an owner when whoever made it is no longer one", async () => {
    world.owners.set("d1", "0xm");
    await access.syncDrive("d1", people({ admins: ["0xm"], members: [] }));
    expect(world.owners.get("d1")).toBe("0xm");
    await access.syncDrive("d1", people({}));
    expect(world.owners.get("d1")).toBe("0xo");
  });

  it("asks the tables nothing while nothing changes", async () => {
    await access.sync(issue, people({}));
    world.fake.getOperationUserPermissions.mockClear();
    await access.sync(issue, people({}));
    expect(world.fake.getOperationUserPermissions).not.toHaveBeenCalled();
  });
});
