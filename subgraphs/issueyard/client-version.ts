import type { SchemaBuilder } from "@powerhousedao/reactor-api";
import {
  CLIENT_TOO_OLD_MESSAGE,
  clientTooOld,
  minimumClientVersion,
} from "../../processors/shared/index.js";
import { CLIENT_VERSION_HEADER } from "../../packages/agent-client/src/version.js";
import { fail } from "./errors.js";

type Headers = Parameters<typeof clientTooOld>[0];

/** Throws `CLIENT_TOO_OLD` in the index subgraph's error shape. */
export function requireCurrentClient(headers: Headers | undefined): void {
  if (clientTooOld(headers))
    fail("CLIENT_TOO_OLD", CLIENT_TOO_OLD_MESSAGE, {
      minimumClientVersion: minimumClientVersion(),
    });
}

type Args = { input?: { once?: { client?: string } | null } };

/** A request from outside always has some, its host at least. */
const isEmpty = (headers: Headers | undefined) =>
  [
    ...(headers instanceof globalThis.Headers
      ? headers.keys()
      : Object.keys(headers ?? {})),
  ].length === 0;

/**
 * What a call says of its version. One within this process, such as a bot's
 * through another app, has no headers, so it says it with its request's id.
 * Nobody else is asked for it there.
 */
function headersOf(headers: Headers | undefined, args: Args | undefined) {
  const client = args?.input?.once?.client;
  return typeof client !== "string" || !isEmpty(headers)
    ? headers
    : { [CLIENT_VERSION_HEADER.toLowerCase()]: client };
}

/**
 * `schema` with one gate over every `mutation` entry built through it, so
 * a mutation added later is gated without its author doing anything.
 */
export function withClientGate<S>(schema: SchemaBuilder<S>): SchemaBuilder<S> {
  type Call = { args?: Args; request?: { headers?: Headers } };
  const build = schema.mutation.bind(schema) as unknown as (
    name: string,
    spec: { resolve: (call: Call) => unknown },
  ) => unknown;
  const mutation = (name: string, spec: { resolve: (call: Call) => unknown }) =>
    build(name, {
      ...spec,
      resolve: (call: Call) => {
        requireCurrentClient(headersOf(call.request?.headers, call.args));
        return spec.resolve(call);
      },
    });
  return { ...schema, mutation } as unknown as SchemaBuilder<S>;
}
