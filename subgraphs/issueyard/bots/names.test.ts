import { expect, it } from "vitest";
import type { BotContext } from "./agreement.js";
import { namesFor, type Yard } from "./yard.js";

const CORA = `0x${"c".repeat(40)}`;
const DAN = `0x${"d".repeat(40)}`;
const GONE = `0x${"e".repeat(40)}`;

it("knows somebody who was added and hasn't opened the workspace yet", async () => {
  const ctx = {
    readers: [],
    memory: new Map(),
    names: (asked: string[]) =>
      Promise.resolve(new Map(asked.includes(CORA) ? [[CORA, "Cora"]] : [])),
  } as unknown as BotContext;
  const yard = {
    workspace: { members: [] },
    roles: new Map([
      [CORA, "MEMBER"],
      [DAN, "MEMBER"],
    ]),
  } as unknown as Yard;
  const nameOf = await namesFor(ctx, yard);
  expect(nameOf(CORA)).toBe("Cora");
  expect(nameOf(DAN)).toBe("somebody without a name yet");
  expect(nameOf(GONE)).toBe("somebody who left");
});
