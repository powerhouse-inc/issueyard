// The loop on its own timer: `world.advance` calls `tick` itself, so these move only the clock.
import type { KyselyPlugin } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Project } from "../../../document-models/project/index.js";
import { ALICE, World } from "../../../tests/harness/github/world.js";
import type { GithubSyncService } from "../service.js";

let world: World;
let asked: string[];
let stops: (() => void)[];

beforeEach(async () => {
  asked = [];
  stops = [];
  world = await World.start();
  const counting: KyselyPlugin = {
    transformQuery({ node }) {
      asked.push(`${node.kind} ${JSON.stringify(node)}`);
      return node;
    },
    transformResult: ({ result }) => Promise.resolve(result),
  };
  world.db = world.db.withPlugin(counting) as typeof world.db;
  await world.open();
  await world.workspace();
  await world.project();
  await world.connectGhCli();
});
afterEach(async () => {
  for (const stop of stops) stop();
  await world.close();
});

const heartbeats = () =>
  asked.filter(
    (one) =>
      one.startsWith("InsertQueryNode") && one.includes("processor_locks"),
  ).length;

/** Starts a server's loop; `at` are the seconds of its ticks from now on. */
function run(service: GithubSyncService) {
  const from = world.clock.nowMs();
  const at: number[] = [];
  const tick = service.scheduler.tick.bind(service.scheduler);
  vi.spyOn(service.scheduler, "tick").mockImplementation(() => {
    at.push((world.clock.nowMs() - from) / 1000);
    return tick();
  });
  const stop = service.scheduler.start();
  stops.push(stop);
  return { at, stop };
}

/** Moves the clock second by second, and lets each server finish what it began. */
async function pass(seconds: number, ...services: GithubSyncService[]) {
  for (let second = 0; second <= seconds; second++) {
    world.clock.advance(second ? 1_000 : 0);
    for (const service of [world.service, ...services])
      await service.scheduler.settle();
  }
}

const lock = () =>
  world.db
    .selectFrom("processor_locks")
    .selectAll()
    .where("name", "=", "github-sync-poll")
    .executeTakeFirstOrThrow();

const seconds = () => world.clock.nowMs() / 1000;

/** A repository whose import needs an eleventh page, which is a second step. */
function bigRepo() {
  const repo = world.github.addRepo({ owner: "acme", name: "api" });
  const at = Date.parse("2020-01-01T00:00:00Z");
  for (let i = 0; i < 1_000; i++)
    world.github.addGitHubIssue(repo, {
      title: `Old ${i}`,
      state: "closed",
      at: at + i,
      closed_at: new Date(at + i).toISOString(),
    });
  world.github.addGitHubIssue(repo, { title: "The last one" });
  return repo;
}

describe("the loop with nothing bound", () => {
  it("asks the database 8 times a minute instead of 60", async () => {
    const { at } = run(world.service);
    await pass(0);
    asked = [];
    await pass(60);
    expect(asked.length).toBe(8);
    expect(at).toEqual([0, 30, 60]);
    expect(heartbeats()).toBe(2);
  });

  it("ticks at once when a repository is bound, and every 5 s from then on", async () => {
    const repo = bigRepo();
    const { at } = run(world.service);
    await pass(7);
    await world.bind(repo, { importClosedSince: "2026-02-01" });
    await world.service.scheduler.settle();
    expect(world.issues()).toHaveLength(0);
    await pass(5);
    expect(at).toEqual([0, 7, 12]);
    expect(world.issues().map((issue) => issue.title)).toEqual([
      "The last one",
    ]);
    asked = [];
    await pass(60);
    expect(at).toHaveLength(15);
    expect(heartbeats()).toBeLessThanOrEqual(3);
  });

  it("keeps a wake that comes during a tick", async () => {
    const { at } = run(world.service);
    await pass(3);
    world.clock.advance(27_000);
    world.service.scheduler.wake();
    await pass(1);
    expect(at).toEqual([0, 30, 30]);
  });

  it("doesn't tick again when it is woken after its end", async () => {
    const { at, stop } = run(world.service);
    await pass(1);
    stop();
    world.service.scheduler.wake();
    await pass(40);
    expect(at).toEqual([0]);
  });

  it("rests again after the last repository is removed", async () => {
    const repo = world.github.addRepo({ owner: "acme", name: "api" });
    const { at } = run(world.service);
    const id = await world.bind(repo);
    await pass(6);
    await world.as(ALICE, world.projectId, [
      Project.actions.removeRepository({ id, at: world.clock.iso() }),
    ]);
    await pass(70);
    expect(at.slice(-3)).toEqual([10, 40, 70]);
  });
});

describe("two servers on one database", () => {
  it("sees a repository that the other one bound within 30 s", async () => {
    const holder = world.service;
    const { at } = run(holder);
    await pass(1);
    await world.open();
    const other = run(world.service);
    await pass(2, holder);
    await world.bind(world.github.addRepo({ owner: "acme", name: "api" }));
    await pass(33, holder);
    expect(at).toEqual([0, 30, 35]);
    // It has no lock, so it can't know whether it may rest.
    expect(other.at.length).toBeGreaterThan(6);
  });

  it("leaves the lock with its holder, and gives it away 90 s after the holder stopped", async () => {
    const first = world.service;
    const working = vi.fn(() => Promise.resolve());
    first.scheduler.onTick(working);
    const { stop } = run(first);
    await pass(1);
    const { holder } = await lock();

    await world.open();
    const taking = vi.fn(() => Promise.resolve());
    world.service.scheduler.onTick(taking);
    run(world.service);
    let oldest = 0;
    for (let i = 0; i < 100; i++) {
      await pass(1, first);
      const row = await lock();
      expect(row.holder).toBe(holder);
      const age = seconds() - new Date(row.heartbeat).getTime() / 1000;
      oldest = Math.max(oldest, age);
    }
    // A server of an older version takes it, too, only after 90 s.
    expect(oldest).toBeLessThanOrEqual(30);
    expect(taking).not.toHaveBeenCalled();

    stop();
    const stopped = new Date((await lock()).heartbeat).getTime() / 1000;
    while (!taking.mock.calls.length && seconds() - stopped < 200)
      await pass(1, first);
    expect(seconds() - stopped).toBeGreaterThan(90);
    expect(seconds() - stopped).toBeLessThanOrEqual(96);

    working.mockClear();
    stops.push(first.scheduler.start());
    await pass(10, first);
    expect(working).not.toHaveBeenCalled();
    expect((await lock()).holder).not.toBe(holder);
  });
});
