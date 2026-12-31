/**
 * The operations of dashboards, cycles and initiatives for a drive that
 * exists only in this browser. It runs the resolvers of the Switchboard's
 * subgraph over this browser's index. An operation's selection is ignored:
 * a caller reads the fields it asked for and never sees the rest.
 */
import {
  Kind,
  parse,
  valueFromASTUntyped,
  type FieldNode,
  type OperationDefinitionNode,
} from "graphql";
import { cycleEntries } from "../../subgraphs/issueyard/cycles.js";
import { initiativeEntries } from "../../subgraphs/issueyard/initiatives.js";
import type * as queries from "../../subgraphs/issueyard/queries.js";
import { widgetEntries } from "../../subgraphs/issueyard/widgets.js";
import { IndexApiError } from "../../ui/lib/index-api.js";
import type { IndexGraphql } from "../../ui/lib/index-graphql.js";

type Entry = {
  resolve?: (call: {
    args: Record<string, unknown>;
    request: undefined;
    subgraph: unknown;
  }) => unknown;
};

function entries(): Map<string, Entry> {
  const found = new Map<string, Entry>();
  const add = (name: string, entry: Entry) => {
    found.set(name, entry);
    return entry;
  };
  const builder = { query: add, mutation: add, subscription: add } as never;
  cycleEntries(builder);
  initiativeEntries(builder);
  widgetEntries(builder);
  return found;
}

export function localIndexGraphql(options: {
  index: queries.IndexReader;
  scope(workspaceId: string): Promise<queries.Scope>;
}): IndexGraphql {
  const known = entries();
  const subgraph = {
    index: () => options.index,
    scope: (_request: unknown, workspaceId: string) =>
      options.scope(workspaceId),
  };
  return async <T>(query: string, variables: Record<string, unknown> = {}) => {
    const operation = parse(query).definitions.find(
      (node): node is OperationDefinitionNode =>
        node.kind === Kind.OPERATION_DEFINITION,
    )!;
    const given: Record<string, unknown> = { ...variables };
    for (const { variable, defaultValue } of operation.variableDefinitions ??
      [])
      if (given[variable.name.value] === undefined && defaultValue)
        given[variable.name.value] = valueFromASTUntyped(defaultValue);
    const data: Record<string, unknown> = {};
    for (const field of operation.selectionSet.selections as FieldNode[]) {
      const resolve = known.get(field.name.value)?.resolve;
      if (!resolve)
        throw new IndexApiError(
          "NOT_AVAILABLE",
          "A workspace that is only in this browser doesn't have this.",
        );
      const args = Object.fromEntries(
        (field.arguments ?? []).map((argument) => [
          argument.name.value,
          valueFromASTUntyped(argument.value, given),
        ]),
      );
      data[field.alias?.value ?? field.name.value] = await resolve({
        args,
        request: undefined,
        subgraph,
      });
    }
    // As it would arrive from a server: dates as text, nothing undefined.
    return JSON.parse(JSON.stringify(data)) as T;
  };
}
