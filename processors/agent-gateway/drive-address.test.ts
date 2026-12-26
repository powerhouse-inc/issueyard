import { describe, expect, it } from "vitest";
import { readDriveAddress, setDriveAddress } from "./drive-address.js";
import { base, type Ctx } from "./tools.js";

describe("the address of a drive's page", () => {
  const origin = "https://connect.example";
  it("keeps the page, without its search, hash and last slash", () => {
    expect(
      readDriveAddress(
        `${origin}/app/d/web-team/?modal=x#/web-team/WEB`,
        origin,
      ),
    ).toBe(`${origin}/app/d/web-team`);
  });
  it("refuses another origin, no origin, another protocol and what isn't a URL", () => {
    expect(
      readDriveAddress("https://evil.example/d/x", origin),
    ).toBeUndefined();
    expect(readDriveAddress(`${origin}/d/x`, undefined)).toBeUndefined();
    expect(readDriveAddress("javascript:alert(1)", "null")).toBeUndefined();
    expect(readDriveAddress("d/x", origin)).toBeUndefined();
  });
});

describe("the links agents get", () => {
  const ctx = (id: string) =>
    ({
      deps: { origin: "https://switchboard.example/mcp" },
      session: { workspace: { id } },
    }) as unknown as Ctx;

  it("point into the drive's page once the app has named it", async () => {
    const written: unknown[] = [];
    const insert = {
      values: (row: unknown) => (written.push(row), insert),
      onConflict: () => insert,
      execute: () => Promise.resolve([]),
    };
    await setDriveAddress(
      { insertInto: () => insert } as never,
      "w1",
      "https://connect.example/d/web-team",
    );
    expect(written).toHaveLength(1);
    expect(`${base(ctx("w1"))}/web-team/issue/WEB-1`).toBe(
      "https://connect.example/d/web-team#/web-team/issue/WEB-1",
    );
    // A workspace of our own Connect keeps the links it had.
    expect(base(ctx("w2"))).toBe("https://switchboard.example");
  });
});
