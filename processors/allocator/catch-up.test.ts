import { expect, it } from "vitest";
import {
  ISSUE,
  World,
  openDb,
} from "../../tests/harness/operations/allocator-world.js";
import { catchUp } from "./catch-up.js";
import { AllocatorService } from "./service.js";
import { lookupNumber, takeNumber } from "./store.js";

async function setup() {
  const db = await openDb();
  const world = new World();
  const service = new AllocatorService(db, world.dispatcher, world.ownership);
  const init = world.create("i", "a");
  const history = [init];
  function current() {
    return {
      header: {
        id: "i",
        documentType: ISSUE,
        revision: { global: history.length },
      },
      state: { global: structuredClone(world.issues.get("i")) },
    };
  }
  async function recover(beforeRead = () => {}) {
    await catchUp(
      db,
      {
        find({ type }) {
          return Promise.resolve({
            results: type === ISSUE ? [current()] : [],
          });
        },
        getOperations() {
          beforeRead();
          return Promise.resolve({
            results: history.map(({ operation }, index) => ({
              ...operation,
              index,
            })),
          });
        },
      },
      () => Promise.resolve(current()),
      service,
    );
    await world.drain(service);
  }
  return { db, world, service, init, history, recover };
}

it("numbers the current project even when an earlier scan claimed the move elsewhere", async () => {
  const { db, world, service, init, history, recover } = await setup();
  const move = world.move("i", "b");
  world.issues.get("i")!.projectId = "a";
  for (const entry of [init, move])
    await takeNumber(db, "i", "a", new Date(), entry.operation.id);
  await recover(() => {
    world.issues.get("i")!.projectId = "b";
    if (history.length === 1) history.push(move);
  });
  await service.onOperations([move]);
  await world.drain(service);
  expect(world.issues.get("i")).toMatchObject({ projectId: "b", number: 1 });
  await recover();
  expect(
    world.dispatched.filter(
      (d) => d.type === "ASSIGN_NUMBER" && d.input.projectId === "b",
    ),
  ).toHaveLength(1);
});

it("reopens a confirmed allocation when the current document has no number", async () => {
  const { world, service, init, recover } = await setup();
  await service.onOperations([init]);
  await world.drain(service);
  world.issues.get("i")!.number = null;
  await recover();
  expect(world.issues.get("i")?.number).toBe(1);
});

it("retires the old number after a move away and back while offline", async () => {
  const { db, world, service, init, history, recover } = await setup();
  await service.onOperations([init]);
  await world.drain(service);
  history.push(world.move("i", "b"), world.move("i", "a"));
  await recover();
  expect(world.issues.get("i")?.number).toBe(2);
  expect((await lookupNumber(db, "a", 1))?.state).toBe("MOVED_OUT");
});

it("does what it can, reports the rest and makes up for it the next time", async () => {
  const db = await openDb();
  const world = new World();
  const first = world.create("first", "a");
  const second = world.create("second", "b");
  const service = new AllocatorService(db, world.dispatcher, world.ownership);
  const doc = (id: string) => ({
    header: { id, documentType: ISSUE },
    state: { global: world.issues.get(id) },
  });
  let failed = true;
  const scan = () =>
    catchUp(
      db,
      {
        find({ type }) {
          if (failed && type === "issueyard/project")
            throw new Error("broken page");
          return Promise.resolve({
            results: type === ISSUE ? [doc("first"), doc("second")] : [],
          });
        },
        getOperations(id) {
          if (failed && id === "first") throw new Error("broken document");
          return Promise.resolve({
            results: [(id === "first" ? first : second).operation],
          });
        },
      },
      (id) => Promise.resolve(doc(id)),
      service,
    );
  await expect(scan()).rejects.toThrow(/broken page[\s\S]*broken document/);
  await world.drain(service);
  expect(world.issues.get("second")?.number).toBe(1);
  failed = false;
  await scan();
  await world.drain(service);
  expect(world.issues.get("first")?.number).toBe(1);
  expect(world.count("ASSIGN_NUMBER")).toBe(2);
});
