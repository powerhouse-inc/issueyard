// Sends one change to the Switchboard and finds out how it went, also over a
// connection that comes and goes. A change that the Switchboard has taken isn't
// called lost: whoever sends it again would make it twice.
import {
  JobFailedError,
  type GraphQLReactorClient,
  type WriteHandle,
} from "@powerhousedao/reactor-browser";
import { operationOutcome, type Action, type PHDocument } from "document-model";
import { isUnreachable } from "./unreachable.js";

type Receipt = Awaited<WriteHandle["readable"]>;
type Job = Receipt["job"];

export type Change = {
  documentId: string;
  branch: string;
  actions: Action[];
  /** The document's revisions before the change, if it is held. */
  since: Readonly<Record<string, number>> | undefined;
};

/** How long to ask what became of a change that the Switchboard has taken. */
const PATIENCE_MS = 60_000;
const ASK_AGAIN_MS = 1000;

/** The outcome, and the document it led to unless that couldn't be read. */
export async function sendChange(
  server: GraphQLReactorClient,
  change: Change,
): Promise<{ receipt: Receipt; document?: PHDocument }> {
  const { documentId, branch, actions } = change;
  let handle: WriteHandle;
  try {
    handle = await server.write.execute(documentId, branch, actions);
  } catch (error) {
    // Perhaps only the answer was lost.
    const receipt = isUnreachable(error) && (await arrived(server, change));
    if (!receipt) throw error;
    return { receipt };
  }
  const receipt = await outcome(server, change, handle);
  try {
    const { token } = receipt;
    const view = { branch };
    const document = await server.get(documentId, view, undefined, token);
    return { receipt, document };
  } catch {
    // The change is made all the same.
    return { receipt };
  }
}

async function outcome(
  server: GraphQLReactorClient,
  change: Change,
  { jobId, readable }: WriteHandle,
): Promise<Receipt> {
  const { documentId, branch } = change;
  const until = Date.now() + PATIENCE_MS;
  let asked = readable;
  for (;;) {
    try {
      return await asked;
    } catch (error) {
      if (error instanceof JobFailedError) throw error;
      if (!isUnreachable(error) || Date.now() > until) {
        // A Switchboard that started anew doesn't know the job any more.
        const receipt = await arrived(server, change);
        if (receipt) return receipt;
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
    asked = server.waitForJob(jobId).then((job) => {
      if (String(job.status) === "FAILED") throw new JobFailedError(job);
      return { job, token: job.consistencyToken, documentId, branch };
    });
  }
}

/** Looks for a change in the document's history. */
async function arrived(
  server: GraphQLReactorClient,
  { documentId, branch, actions, since }: Change,
): Promise<Receipt | undefined> {
  const [{ scope }] = actions;
  if (!since) return undefined;
  const { results } = await server
    .getOperations(
      documentId,
      { branch, scopes: [scope] },
      { sinceRevision: since[scope] ?? 0 },
    )
    .catch(() => ({ results: [] }));
  const made = results.filter((operation) =>
    actions.some((action) => action.id === operation.action.id),
  );
  if (made.length < actions.length) return undefined;
  const outcomes = made.map((operation) => ({
    actionId: operation.action.id,
    scope,
    index: operation.index,
    ...operationOutcome(operation),
  }));
  const token = {
    version: 1 as const,
    createdAtUtcIso: new Date().toISOString(),
    coordinates: [],
  };
  const job: Job = {
    id: "",
    documentId,
    status: "READ_READY" as Job["status"],
    createdAtUtcIso: token.createdAtUtcIso,
    consistencyToken: token,
    meta: { batchId: "", batchJobIds: [] },
    result: {
      actions: outcomes,
      allApplied: outcomes.every((one) => one.kind === "applied"),
    },
  };
  return { job, token, documentId, branch };
}
