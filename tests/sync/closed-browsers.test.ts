/** @module-tag slow */
import { expect, it } from "vitest";
import { removeClosedBrowsers } from "../../subgraphs/issueyard/closed-browsers.js";
import { Spike } from "../harness/spike-model/index.js";
import { switchboardSyncManager } from "../harness/two-reactors/index.js";
import { startQ17 } from "./q17-fixtures.js";

it("removes the silent channel while the polling browser keeps receiving changes", async () => {
  const run = await startQ17();
  const { pair, driveId, alice: closed, bob: open } = run;
  try {
    const server = pair.switchboard.client;
    const sync = switchboardSyncManager(pair.switchboard);
    const file = await server.write.drives.addFile(
      driveId,
      await server.read.newDocument(Spike.documentModel.global.id, {
        name: "Count",
      }),
    );
    await file.readable;
    const ids = [driveId, file.documentId];
    await pair.settle(ids);
    closed.link.online = false;
    const closedId = closed.syncManager.list()[0].meta.id;
    const openId = open.syncManager.list()[0].meta.id;
    const cutoff = sync.getByName(closedId).channel.lastHolderPollUtcMs();
    if (!cutoff) throw new Error("Missing browser poll");
    const increment = async () => {
      const write = await server.write.execute(file.documentId, "main", [
        Spike.actions.increment({ by: 1 }),
      ]);
      await write.readable;
    };
    await increment();
    await pair.settle(ids);
    expect(
      sync.getByName(openId).channel.lastHolderPollUtcMs(),
    ).toBeGreaterThan(cutoff);
    await removeClosedBrowsers(sync, cutoff, 1);
    expect(sync.list().map((remote) => remote.meta.name)).toEqual([openId]);
    await increment();
    await pair.settle(ids);
    expect((await open.client.read.get(file.documentId)).state).toMatchObject({
      global: { counter: 2 },
    });
  } finally {
    await run.stop();
  }
}, 120_000);
