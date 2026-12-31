// Initiative documents (09 "Initiatives"): where they live and how Connect
// stores a new one. One `issueyard/initiative` document per initiative in
// the workspace drive, born with its policy (04 "Building and adopting a
// policy").
import { attachPolicy } from "../../lib/document-policy.js";
import { makeDocument } from "../../lib/make-document.js";
import { getFullReactorClient } from "../../lib/reactor.js";
import type { DocumentOf } from "document-model";
import { InitiativeV1 } from "../../../document-models/index.js";
import { initiativePolicy } from "../../../document-models/initiative/policy.js";
import { at, newId } from "../../lib/dispatch.js";
import { type WorkspaceState } from "../../lib/workspace.js";

export const INITIATIVE_TYPE = "issueyard/initiative";

export type InitiativeDocument = DocumentOf<typeof InitiativeV1>;
export type InitiativeAction = Parameters<typeof InitiativeV1.reducer>[1];
export type InitiativeState = InitiativeDocument["state"]["global"];

export type NewInitiative = {
  title: string;
  description: string;
  status: InitiativeState["status"];
  priority: InitiativeState["priority"];
  ownerAddress: string | null;
  startDate: string | null;
  targetDate: string | null;
  projectIds: string[];
};

/** Stores a new initiative in the workspace drive and returns its document id. */
export async function createInitiative(input: {
  driveId: string;
  workspace: WorkspaceState;
  initiative: NewInitiative;
}): Promise<string> {
  const client = getFullReactorClient();
  if (!client)
    throw new Error("This workspace isn't open yet. Try again in a moment.");
  const { initiative } = input;
  const draft = await client.read.newDocument(INITIATIVE_TYPE);
  await attachPolicy(
    client,
    draft,
    initiativePolicy(
      input.workspace.rosters,
      input.workspace.switchboard.address ?? "",
    ),
  );
  draft.header.name = initiative.title;
  await makeDocument(client, input.driveId, draft, [
    InitiativeV1.actions.initInitiative({
      title: initiative.title,
      description: initiative.description,
      revisionId: newId(),
      status: initiative.status,
      ownerAddress: initiative.ownerAddress,
      priority: initiative.priority,
      startDate: initiative.startDate,
      targetDate: initiative.targetDate,
      projectIds: initiative.projectIds,
      at: at(),
    }),
  ]);
  return draft.header.id;
}
