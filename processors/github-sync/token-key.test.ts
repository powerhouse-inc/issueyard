import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tokenKey } from "./config.js";
import { decryptToken, encryptToken } from "./crypto.js";

const MASTER = "ab".repeat(32);

const set = (own: string, workflows: string) => {
  vi.stubEnv("ISSUEYARD_TOKEN_KEY", own);
  vi.stubEnv("PH_WORKFLOWS_SECRETS_MASTER_KEY", workflows);
};
afterEach(() => vi.unstubAllEnvs());

describe("the key that GitHub tokens are stored with", () => {
  it("is Issueyard's own when there is one", () => {
    const own = randomBytes(32);
    set(own.toString("base64"), MASTER);
    expect(tokenKey()?.equals(own)).toBe(true);
  });

  it("else comes from the workflows' key, without being it", () => {
    set("", MASTER);
    const key = tokenKey();
    expect(key).toHaveLength(32);
    expect(key?.toString("hex")).not.toBe(MASTER);
    expect(decryptToken(encryptToken("a token"))).toBe("a token");
    set("", "cd".repeat(32));
    expect(tokenKey()?.equals(key as Buffer)).toBe(false);
  });

  it("isn't replaced when it is set and wrong", () => {
    set("too short", MASTER);
    expect(tokenKey()).toBeUndefined();
  });

  it("is missing without either, and no token is stored", () => {
    set("", "too short");
    expect(tokenKey()).toBeUndefined();
    expect(() => encryptToken("a token")).toThrow("no key");
  });
});
