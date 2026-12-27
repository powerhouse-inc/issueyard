import type { OperationWithContext } from "document-model";
import { describe, expect, it } from "vitest";
import { FirstOnly } from "./first-only.js";

const change = (index: number, ordinal = index) =>
  ({
    operation: { id: `op-${index}`, index },
    context: { documentId: "d", scope: "global", ordinal },
  }) as unknown as OperationWithContext;

describe("one of a processor for all drives", () => {
  it("does each change once, and the second drive waits until it is done", async () => {
    const first = new FirstOnly();
    const seen: string[] = [];
    let finish = () => {};
    const slow = new Promise<void>((resolve) => (finish = resolve));
    const one = first.run([change(1), change(2)], async (fresh) => {
      await slow;
      seen.push(...fresh.map((entry) => entry.operation.id));
      return [];
    });
    let over = false;
    const two = first
      .run([change(1), change(2), change(3)], (fresh) => {
        seen.push(...fresh.map((entry) => entry.operation.id));
        return Promise.resolve([]);
      })
      .then(() => (over = true));
    await new Promise((resolve) => setTimeout(resolve, 5));
    // Its cursor may not pass a change that nobody has finished.
    expect(over).toBe(false);
    finish();
    await Promise.all([one, two]);
    expect(seen).toEqual(["op-1", "op-2", "op-3"]);
  });

  it("leaves what failed to the next drive's instance", async () => {
    const first = new FirstOnly();
    const [a, b] = [change(1), change(2)];
    await first.run([a, b], () => Promise.resolve([b]));
    await expect(
      first.run([change(3)], () => Promise.reject(new Error("gone"))),
    ).rejects.toThrow("gone");
    const again: number[] = [];
    await first.run([change(1), change(2), change(3)], (fresh) => {
      again.push(...fresh.map((entry) => entry.operation.index));
      return Promise.resolve([]);
    });
    expect(again).toEqual([2, 3]);
  });

  it("takes an operation that a merge delivers again, and all after the tables were emptied", async () => {
    const first = new FirstOnly();
    let calls = 0;
    const work = (fresh: OperationWithContext[]) => {
      calls += fresh.length;
      return Promise.resolve([]);
    };
    await first.run([change(1)], work);
    await first.run([change(1, 9)], work);
    expect(calls).toBe(2);
    first.forget();
    await first.run([change(1)], work);
    expect(calls).toBe(3);
  });
});
