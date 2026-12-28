import { describe, expect, it } from "vitest";
import { ALICE, BOB, workspace } from "../testing/documents.js";
import { memberItems } from "./picker.js";

describe("memberItems", () => {
  it("offers people by name, whoever is choosing first, and gives their address", () => {
    const { members } = workspace({
      members: [
        { address: BOB, handle: "frank", displayName: "Frank" },
        { address: ALICE, handle: "alice", displayName: "Alice Liddell" },
      ],
    }).state.global;
    expect(
      memberItems(members, ALICE).map(({ value, label, keywords }) => ({
        value,
        label,
        keywords,
      })),
    ).toEqual([
      { value: ALICE, label: "Alice Liddell (you)", keywords: ["alice"] },
      { value: BOB, label: "Frank", keywords: ["frank"] },
    ]);
  });
});
