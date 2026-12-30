// The courier on its own timer: `w.pass` looks by itself, so these move only the clock.
import type { KyselyPlugin } from "kysely";
import {
  webhookWorld,
  type WebhookWorld,
} from "../../../tests/harness/webhooks/index.js";
import { CLAIM_MS } from "../config.js";
import { Courier } from "../courier.js";
import { claimDelivery } from "../store.js";

let w: WebhookWorld;
beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  w = await webhookWorld();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await w.end();
});

/** Starts the courier anew; `pass` moves the clock second by second and says when something arrived. */
function restarted() {
  const look = vi.spyOn(Courier.prototype, "look");
  w.restart();
  let now = 0;
  return async (seconds: number) => {
    const arrived: number[] = [];
    for (let second = 0; second <= seconds; second++) {
      const before = w.service.received.length;
      w.clock.advance(second ? 1_000 : 0);
      now += second ? 1 : 0;
      for (const courier of new Set(look.mock.contexts))
        await (courier as Courier).settled();
      if (w.service.received.length > before) arrived.push(now);
    }
    return arrived;
  };
}

/** A message whose first try failed. */
async function failedOnce() {
  w.service.answer((nth) => ({ status: nth === 1 ? 500 : 200 }));
  await w.add();
  await w.create();
  await w.pass();
  expect(w.service.received).toHaveLength(1);
}

it("asks the database 4 times a minute instead of 16 when nothing waits", async () => {
  let asked = 0;
  const counting: KyselyPlugin = {
    transformQuery({ node }) {
      asked += 1;
      return node;
    },
    transformResult: ({ result }) => Promise.resolve(result),
  };
  const courier = new Courier({
    db: w.tables.withPlugin(counting),
    access: {} as never,
    clock: w.clock,
    read: w.read,
    owned: (id) => w.engine.owned(id),
    named: () => new Set(),
  });
  courier.start();
  w.clock.advance(0);
  await courier.settled();
  asked = 0;
  for (let second = 0; second < 60; second++) {
    w.clock.advance(1_000);
    await courier.settled();
  }
  courier.stop();
  expect(asked).toBe(4);
});

it("sends after 5 s of quiet, and again after 20 s, 2 min and 10 min, without waiting for the next look", async () => {
  w.service.answer(() => ({ status: 500 }));
  await w.add();
  const pass = restarted();
  await pass(2);
  await w.create();
  const [first, ...retries] = await pass(800);
  expect(first).toBeLessThanOrEqual(8);
  expect(retries).toHaveLength(3);
  for (const [i, after] of [20, 120, 600].entries()) {
    const waited = retries[i] - [first, ...retries][i];
    expect(waited).toBeGreaterThanOrEqual(after);
    expect(waited).toBeLessThanOrEqual(after + 1);
  }
});

it("looks at once after a restart", async () => {
  await failedOnce();
  w.clock.advance(20_000);
  expect(await restarted()(0)).toHaveLength(1);
});

it("sends within two minutes what a server took and never sent", async () => {
  await failedOnce();
  const row = await w.tables
    .selectFrom("webhook_deliveries")
    .selectAll()
    .executeTakeFirstOrThrow();
  await claimDelivery(w.tables, row, w.clock.nowMs() + CLAIM_MS);
  const [arrived] = await restarted()(120);
  expect(arrived).toBeGreaterThanOrEqual(60);
  expect(arrived).toBeLessThanOrEqual(120);
});

it("looks again within a minute after the database failed", async () => {
  await failedOnce();
  w.clock.advance(20_000);
  const broken = vi.spyOn(w.tables, "selectFrom").mockImplementation(() => {
    throw new Error("no database");
  });
  const pass = restarted();
  expect(await pass(0)).toEqual([]);
  broken.mockRestore();
  expect(await pass(60)).toHaveLength(1);
});
