import { describe, expect, it, vi } from "vitest";
import { attachPolicy, enforcesPolicies } from "./document-policy.js";

class AuthEnforcementDisabledError extends Error {
  override name = "AuthEnforcementDisabledError";
}

const POLICY = { grants: ["members"] };

describe("the policy of a new document", () => {
  it("is attached where the reactor decides writes by policy", async () => {
    const client = { write: { evaluateActions: vi.fn(async () => []) } };
    const draft = { state: {} };
    await attachPolicy(client, draft, POLICY);
    expect(draft.state).toEqual({ auth: POLICY });
  });

  it("is left off where the enforcement flags are off, so the reactor doesn't refuse the member's own write (Q38)", async () => {
    const client = {
      write: {
        evaluateActions: vi.fn(async () => {
          throw new AuthEnforcementDisabledError("off");
        }),
      },
    };
    const draft = { state: {} };
    await attachPolicy(client, draft, POLICY);
    expect(draft.state).toEqual({});
    expect(await enforcesPolicies(client)).toBe(false);
  });

  it("asks each reactor once", async () => {
    const evaluateActions = vi.fn(async () => []);
    const client = { read: { evaluateActions } };
    await attachPolicy(client, { state: {} }, POLICY);
    await attachPolicy(client, { state: {} }, POLICY);
    expect(evaluateActions).toHaveBeenCalledTimes(1);
  });

  it("is attached when the probe fails for another reason, or the reactor can't be asked", async () => {
    const failing = {
      write: {
        evaluateActions: vi.fn(async () => {
          throw new Error("document not found");
        }),
      },
    };
    expect(await enforcesPolicies(failing)).toBe(true);
    expect(await enforcesPolicies({ write: {} })).toBe(true);
  });
});
