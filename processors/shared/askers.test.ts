import { describe, expect, it } from "vitest";
import type { Action } from "document-model";
import { askerOf, deleterOf, noteAsker, watchAskers } from "./askers.js";
import { behind, noteBehind } from "./behind.js";

const ANN = "0x00000000000000000000000000000000000000Aa";
const BOB = "0x00000000000000000000000000000000000000Bb";
const ROOT = "0x00000000000000000000000000000000000000cc";
const T = 1_800_000_000_000;

describe("who asked for a change without a signature", () => {
  it("is whoever was let make it, and only for a moment", () => {
    noteAsker("a", "SET_STATUS", ANN, T);
    expect(askerOf("a", "SET_STATUS", T + 900)).toBe(ANN.toLowerCase());
    expect(askerOf("a", "ADD_COMMENT", T + 900)).toBeUndefined();
    expect(askerOf("b", "SET_STATUS", T + 900)).toBeUndefined();
    expect(askerOf("a", "SET_STATUS", T + 31_000)).toBeUndefined();
  });

  it("is the last of two people, or nobody when they were too close", () => {
    noteAsker("c", "SET_STATUS", ANN, T);
    noteAsker("c", "SET_STATUS", BOB, T + 6_000);
    expect(askerOf("c", "SET_STATUS", T + 6_100)).toBe(BOB.toLowerCase());
    noteAsker("c", "SET_STATUS", ANN, T + 7_000);
    expect(askerOf("c", "SET_STATUS", T + 7_100)).toBeUndefined();
  });

  it("is heard from the Switchboard's own answer, which stays the same", async () => {
    class Service {
      readonly admins = [ANN];
      isSupremeAdmin = (address?: string) => address === ROOT;
      canMutate(_id: string, _type: string, address?: string) {
        return Promise.resolve(this.admins.includes(address ?? ""));
      }
      canWrite(_id: string, address?: string) {
        return Promise.resolve(this.admins.includes(address ?? ""));
      }
    }
    const service = new Service();
    const written: string[] = [];
    const writes = {
      execute: (_id: string, _branch: string, actions: Action[]) =>
        Promise.resolve(written.push(...actions.map(({ id }) => id))),
      deleteDocument: (id: string) => Promise.resolve(written.push(id)),
    };
    watchAskers(service, writes);
    watchAskers(service, writes);
    expect(await service.canMutate("d", "SET_STATUS", ANN)).toBe(true);
    expect(await service.canMutate("e", "SET_STATUS", BOB)).toBe(false);
    expect(await service.canMutate("e", "SET_STATUS")).toBe(false);
    expect(await service.canWrite("f", ANN)).toBe(true);
    expect(await service.canWrite("g", BOB)).toBe(false);
    expect(askerOf("d", "SET_STATUS")).toBe(ANN.toLowerCase());
    expect(askerOf("e", "SET_STATUS")).toBeUndefined();
    expect(deleterOf("f")).toBe(ANN.toLowerCase());
    expect(deleterOf("g")).toBeUndefined();

    const action = (id: string, signed = false) =>
      ({
        id,
        context: signed ? { signer: { signatures: [["s"]] } } : undefined,
      }) as unknown as Action;
    const change = async (by: string, ...actions: Action[]) => {
      await (async () => Promise.resolve(service.isSupremeAdmin(by)))();
      await writes.execute("h", "main", actions);
      await writes.deleteDocument(`gone-${by}`);
    };
    noteBehind(["bot"], { address: BOB });
    await Promise.all([
      change(ROOT, action("one"), action("signed", true), action("bot")),
      change(ANN, action("two")),
    ]);
    expect(written).toHaveLength(6);
    expect(behind("one")).toEqual({ address: ROOT });
    expect(behind("signed")).toBeUndefined();
    expect(behind("bot")).toEqual({ address: BOB });
    expect(behind("two")).toBeUndefined();
    expect(behind(`gone-${ROOT}`)).toEqual({ address: ROOT });
    expect(behind(`gone-${ANN}`)).toBeUndefined();
  });
});
