import { attachPolicy } from "../../lib/document-policy.js";
import { getFullReactorClient } from "../../lib/reactor.js";
import { Plan } from "document-models/plan";
import { planPolicy } from "../../../document-models/plan/policy.js";
import { at, newId } from "../../lib/dispatch.js";
import type { WorkspaceState } from "../../lib/workspace.js";
import { makeDocument } from "../../lib/make-document.js";
import { PLAN_TYPE } from "../../lib/workspace.js";

/** Stores a new plan on the issue and returns its document id. */
export async function createPlan(input: {
  driveId: string;
  workspace: WorkspaceState;
  issueId: string;
  title: string;
  body?: string;
}) {
  const client = getFullReactorClient();
  if (!client)
    throw new Error("This workspace isn't open yet. Try again in a moment.");
  const draft = await client.read.newDocument(PLAN_TYPE);
  const policy = planPolicy(
    input.workspace.rosters,
    input.workspace.switchboard.address ?? "",
  );
  await attachPolicy(client, draft, policy);
  draft.header.name = input.title;
  await makeDocument(client, input.driveId, draft, [
    Plan.actions.initPlan({
      issueId: input.issueId,
      title: input.title,
      body: input.body ?? "",
      revisionId: newId(),
      at: at(),
    }),
  ]);
  return draft.header.id;
}
