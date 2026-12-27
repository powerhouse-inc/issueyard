/** The route of the incoming webhooks, with what it reads and writes through. */
import type { ScopedRouteHandle, Subgraph } from "@powerhousedao/reactor-api";
import type { Call, Values } from "../bots/agreement.js";
import type { Writer } from "../bots/changes.js";
import { IncomingRoute } from "./route.js";

type Host = Pick<Subgraph, "graphqlManager" | "http" | "reactorClient">;

/** Queries in process, as this person. */
const askAs =
  ({ graphqlManager }: Host, address: string): Call =>
  async (subgraph, query, variables = {}) => {
    const { data, errors } = await graphqlManager.executeSubgraph(
      subgraph ?? "r",
      {
        query,
        variables,
        user: {
          address,
          chainId: 1,
          networkId: "eip155",
          appKey: "issueyard",
        },
      },
    );
    if (errors?.length || !data)
      throw new Error(errors?.at(0)?.message ?? "no answer");
    return data as Values;
  };

/** Writes that the Switchboard signs itself. */
const writerOf = ({ reactorClient }: Host): Writer => ({
  add: async (document, driveId) =>
    (await reactorClient.write.drives.addFile(driveId, document)).readable,
  execute: async (id, actions) => {
    const handle = await reactorClient.write.execute(id, "main", actions);
    return (await handle.readable).job;
  },
});

export function takeDeliveries(host: Host): ScopedRouteHandle {
  const route = new IncomingRoute((address) => ({
    ask: askAs(host, address),
    writer: writerOf(host),
  }));
  return host.http.nodeRoute({
    method: "POST",
    path: "hooks/:token",
    auth: "public",
    handler: (req, res, { params }) =>
      route.handle(req, res, params.token ?? ""),
  });
}
