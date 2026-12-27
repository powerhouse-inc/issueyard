/**
 * What Power Chat hands an offer's tools and changes, on a tracker
 * Switchboard: queries and mutations in process, in one person's name. It is
 * done as Power Chat does it (`appsOn` in its `subgraphs/power-chat-api`,
 * and `mutate-here.ts`): queries through `executeSubgraph`, mutations through
 * the subgraph's own resolvers with a context that says who it is.
 */
import {
  createGatewayAdapter,
  createSchema,
  type Context,
  type GraphQLManager,
} from "@powerhousedao/reactor-api";
import { ConsoleLogger } from "document-model";
import type {
  Answer,
  BotContext,
  Plan,
  Values,
} from "../../../subgraphs/issueyard/bots/agreement.js";
import type { TestIdentity } from "../renown/index.js";
import type { TestSwitchboard } from "../switchboard/index.js";
import {
  answerFrom,
  assistantFrom,
  isSamePlan,
  planFrom,
} from "./power-chat.js";

/** A tracker, or any other Switchboard with the package. */
type Tracker = { switchboard: TestSwitchboard };

type Reply = {
  data?: Values | null;
  errors?: { message: string }[];
};

const asUser = (address: string) => ({
  address,
  chainId: 1,
  networkId: "eip155",
  appKey: "power-chat",
});

const managerOf = (tracker: Tracker) =>
  (
    tracker.switchboard.handle as unknown as {
      api: { graphqlManager: GraphQLManager };
    }
  ).api.graphqlManager;

function told({ data, errors }: Reply): Values {
  if (errors?.length || !data)
    throw new Error(errors?.at(0)?.message ?? "no answer");
  return data;
}

/** A subgraph by its name; null for the one that reads all documents. */
export const askAs =
  (tracker: Tracker, address: string) =>
  async (subgraph: string | null, query: string, variables: Values = {}) =>
    told(
      await managerOf(tracker).executeSubgraph(subgraph ?? "r", {
        query,
        variables,
        user: asUser(address),
      }),
    );

export const changeAs =
  (tracker: Tracker, address: string) =>
  async (
    subgraph: string | null,
    mutation: string,
    variables: Values = {},
  ): Promise<Values> => {
    const { read, write } = tracker.switchboard.client;
    const target = managerOf(tracker).getSubgraphByName(subgraph ?? "r")!;
    const models = await read.getDocumentModelModules();
    const schema = createSchema(
      models.results,
      target.resolvers as Parameters<typeof createSchema>[1],
      target.typeDefs,
    );
    const host = await createGatewayAdapter(
      "stitching",
      new ConsoleLogger(["power-chat"]),
    );
    const context = {
      user: asUser(address),
      headers: {},
      db: undefined,
      clients: { read, write },
    } as unknown as Context;
    try {
      const run = await host.createHandler(schema, () =>
        Promise.resolve(context),
      );
      const response = await run(
        new Request("http://in-process/graphql", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: mutation, variables }),
        }),
      );
      return told((await response.json()) as Reply);
    } finally {
      await host.stop();
    }
  };

export type ContextOptions = {
  driveId: string;
  /** The owner of the bot first; an id without an address is somebody unknown. */
  readers: (TestIdentity | string)[];
  types?: string[] | null;
  now?: number;
  /** What the chat calls people, by address. */
  names?: Record<string, string>;
};

const idOf = (reader: TestIdentity | string) =>
  (typeof reader === "string" ? reader : reader.address).toLowerCase();

/** What Power Chat gives a tool for one question. */
export function botContext(
  tracker: Tracker,
  { driveId, readers, types = null, now, names = {} }: ContextOptions,
): BotContext {
  const people = new Map(
    Object.entries(names).map(([address, name]) => [
      address.toLowerCase(),
      name,
    ]),
  );
  return {
    driveId,
    types,
    readers: readers.map(idOf),
    now: now ?? Date.now(),
    signal: new AbortController().signal,
    ask: askAs(tracker, idOf(readers[0])),
    names: (addresses) =>
      Promise.resolve(
        new Map(
          addresses.flatMap((address) => {
            const name = people.get(address);
            return name === undefined ? [] : [[address, name] as const];
          }),
        ),
      ),
    memory: new Map(),
  };
}

/** The documents of a drive with their types, as Power Chat lists them. */
export async function lyingIn(tracker: Tracker, driveId: string) {
  const { read } = tracker.switchboard.client;
  const types = new Map<string, string>();
  let cursor: string | undefined = "";
  while (cursor !== undefined) {
    const page: {
      results: { id: string; documentType?: string }[];
      nextCursor?: string;
    } = await read.drives.listNodes(driveId, undefined, { cursor, limit: 100 });
    for (const { id, documentType } of page.results)
      if (documentType) types.set(id, documentType);
    cursor = page.nextCursor;
  }
  return types;
}

/** The offer as Power Chat finds it, once its checks took all of it. */
export function offerHere() {
  const registry = (globalThis as Record<symbol, unknown>)[
    Symbol.for("powerhouse.assistants")
  ] as Map<string, unknown> | undefined;
  const offer = assistantFrom(registry?.get("issueyard"));
  if (!offer) throw new Error("Power Chat wouldn't take the offer");
  return offer;
}

/** Runs a tool and holds its answer to what Power Chat lets through. */
export async function look(
  tracker: Tracker,
  ctx: BotContext,
  name: string,
  args: Values = {},
): Promise<Answer> {
  const tool = offerHere().tools.find((one) => one.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return answerFrom(
    await tool.run(args, ctx),
    await lyingIn(tracker, ctx.driveId),
    ctx.types,
  );
}

const changeNamed = (name: string) => {
  const change = offerHere().changes?.find((one) => one.name === name);
  if (!change) throw new Error(`no change ${name}`);
  return change;
};

export const propose = async (ctx: BotContext, name: string, args: Values) =>
  planFrom(await changeNamed(name).plan(args, ctx));

export type People = { asker: string; decided: string };

/**
 * Says yes to a plan: it is worked out again and has to be the same, then the
 * app carries it out.
 */
export async function allow(
  tracker: Tracker,
  ctx: BotContext,
  name: string,
  args: Values,
  planned: Plan,
  changeId: string,
  by: People,
): Promise<Answer> {
  const change = changeNamed(name);
  const again = planFrom(
    await change.plan(args, { ...ctx, memory: new Map() }),
  );
  if (!isSamePlan(again, planned)) throw new Error("another plan");
  return carryOut(tracker, ctx, name, planned, changeId, by);
}

export async function carryOut(
  tracker: Tracker,
  ctx: BotContext,
  name: string,
  planned: Plan,
  changeId: string,
  by: People,
): Promise<Answer> {
  const answer = await changeNamed(name).run(planned.todo, {
    ...ctx,
    memory: new Map(),
    change: changeAs(tracker, ctx.readers[0]),
    by: { bot: "Helper", owner: "Owner", ...by },
    changeId,
  });
  const lying = await lyingIn(tracker, ctx.driveId);
  return answerFrom(answer, lying, ctx.types, true);
}
