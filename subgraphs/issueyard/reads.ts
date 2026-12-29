/** The read side of 18 as a Switchboard serves it: `queries.ts`, with the reactor's filters and the search limit. */
import {
  readableDocumentsSubquery,
  type ReadableFilter,
} from "@powerhousedao/reactor-api";
import { consumeSearch } from "../../processors/agent-gateway/index.js";
import { signedForOfIssue } from "../../processors/notifier/index.js";
import { fail, notFound } from "./errors.js";
import * as queries from "./queries.js";

export * from "./queries.js";

/** `queries.scopeOf`, for the filters the reactor answers with. */
export const scopeOf = (
  db: queries.IndexReader,
  workspaceId: string,
  viewer: string,
  accessFor: (driveId: string) => Promise<ReadableFilter>,
): Promise<queries.Scope> =>
  queries.scopeOf(db, workspaceId, viewer, async (driveId) => {
    const filter = await accessFor(driveId);
    return filter.kind === "ids"
      ? { kind: "ids", ids: () => readableDocumentsSubquery(filter) }
      : { kind: filter.kind };
  });

/** One bucket with `iy_search` and `iy_issue_list` with `query` (14 §9). */
export const searchIssues: typeof queries.searchIssues = async (
  db,
  scope,
  args,
  ...rest
) => {
  const slot = consumeSearch(scope.viewer, 1);
  if (!slot.ok)
    fail("RATE_LIMITED", "Too many calls; try again shortly.", {
      retryAfter: slot.retryAfter,
    });
  return queries.searchIssues(db, scope, args, ...rest);
};

/** For the issue's history: whom the Switchboard signed its operations for. */
export async function issueSignedFor(
  db: queries.IndexReader,
  scope: queries.Scope,
  issueId: string,
) {
  const issue = await db
    .selectFrom("issues")
    .select("id")
    .where("id", "=", issueId)
    .where(queries.readable(scope, "issues", "id"))
    .executeTakeFirst();
  return issue ? signedForOfIssue(issueId) : notFound("issue");
}
