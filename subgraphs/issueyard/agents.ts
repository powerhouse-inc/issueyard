/** Approving, granting and revoking agents (10 "Pairing", "Expiry and revocation"). */
import { Workspace } from "../../document-models/workspace/index.js";
import {
  agentRevokedIn,
  checkApproval,
  gateway,
  markApproved,
  ownedWorkspaces,
  PairingError,
} from "../../processors/agent-gateway/index.js";
import {
  at,
  RANK,
  requireRole,
  requireServer,
  run,
  workspaceOf,
  type AdminContext,
  type WorkspaceState,
} from "./admin.js";
import { fail, forbidden } from "./errors.js";
import { requireOwnedWorkspace } from "./owner-guard.js";

type AgentEntry = WorkspaceState["agents"][number];

/** `AgentInfo` of 18, without `lastUsedAt`, which the resolver adds. */
function agentInfo(agent: AgentEntry) {
  return {
    id: agent.id,
    label: agent.label,
    appKey: agent.appKey,
    onBehalfOf: agent.onBehalfOf,
    access: agent.access,
    revokedAt: agent.revokedAt ?? null,
  };
}

function pairingFailed(error: unknown): never {
  if (error instanceof PairingError) fail(error.code, error.message);
  throw error;
}

/** One workspace an agent may work in, and what it may do there (10 "Pairing"). */
export type AgentGrant = {
  workspaceId: string;
  access: AgentEntry["access"];
  mayPostToGitHub: boolean;
  defaultProjectId?: string | null;
  /** The projects the agent may work in; null or absent for every project. */
  projectIds?: readonly string[] | null;
};

type Delegation = (
  address: string,
  appKey: string,
) => Promise<{ held: boolean; expiresAt: string | null }>;

async function requireDelegation(
  delegation: Delegation,
  address: string,
  appKey: string,
) {
  const held = await delegation(address, appKey);
  if (!held.held)
    fail(
      "DELEGATION_MISSING",
      "Renown holds no delegation from your account to this agent's key. Approve it in Renown, then try again.",
    );
  return held;
}

/** A workspace this Switchboard owns where the caller may register an agent. */
async function grantable(context: AdminContext, grant: AgentGrant) {
  await requireOwnedWorkspace(context, grant.workspaceId);
  const workspace = await requireRole(context, grant.workspaceId, "MEMBER");
  if (
    grant.defaultProjectId &&
    !workspace.state.projects.some(
      (project) => project.projectId === grant.defaultProjectId,
    )
  )
    fail(
      "INVALID_INPUT",
      `The default project isn't in ${workspace.state.name}.`,
    );
  if (grant.projectIds) {
    if (grant.projectIds.length === 0)
      fail("INVALID_INPUT", "Pick at least one project, or all projects.");
    if (new Set(grant.projectIds).size !== grant.projectIds.length)
      fail("INVALID_INPUT", "Name each project once.");
    const known = new Set(
      workspace.state.projects.map((project) => project.projectId),
    );
    if (grant.projectIds.some((id) => !known.has(id)))
      fail(
        "INVALID_INPUT",
        `A project you picked isn't in ${workspace.state.name}.`,
      );
  }
  return workspace;
}

/** The caller's agents with `agentId` in the workspaces this Switchboard owns. */
async function ownAgent(context: AdminContext, agentId: string) {
  const { deps } = await gateway();
  const entries = (await ownedWorkspaces(deps, context.host.key))
    .flatMap((workspace) => workspace.agents)
    .filter(
      (agent) => agent.id === agentId && agent.onBehalfOf === context.caller,
    );
  const live = entries.find((agent) => !agent.revokedAt);
  if (!live)
    fail("AGENT_NOT_FOUND", "This agent isn't yours, or it was revoked.");
  return live;
}

/**
 * `approveAgent`: the caller made the pairing, the fingerprint matches,
 * and Renown holds the member's delegation to the key. Only then is the
 * key registered, in every workspace and mode (D13, 10 criterion 16). A new
 * agent is registered under one id in each workspace of `grants`; a
 * renewal gets the new expiry in every workspace that still grants it.
 */
export async function approveAgent(
  context: AdminContext,
  input: {
    pairingId: string;
    fingerprint: string;
    grants?: readonly AgentGrant[] | null;
  },
  delegation: Delegation,
) {
  await requireServer(context);
  const { db, deps } = await gateway();
  const grants = input.grants ?? [];
  const pairing = await checkApproval(
    db,
    { ...input, caller: context.caller },
    context.now(),
  ).catch(pairingFailed);
  const stamp = at(context);
  let id: string;
  let workspaceIds: string[];
  if (pairing.agentId) {
    if (grants.length > 0)
      fail(
        "INVALID_INPUT",
        "A renewal keeps the agent's workspaces. Change them in Settings → Your agents.",
      );
    id = pairing.agentId;
    const renewed = (await ownedWorkspaces(deps, context.host.key)).filter(
      (workspace) =>
        workspace.agents.some(
          (agent) =>
            agent.id === id &&
            agent.appKey === pairing.did &&
            agent.onBehalfOf === context.caller &&
            !agent.revokedAt,
        ),
    );
    if (renewed.length === 0)
      fail("AGENT_NOT_FOUND", "This agent isn't yours, or it was revoked.");
    const held = await requireDelegation(
      delegation,
      pairing.member,
      pairing.did,
    );
    workspaceIds = renewed.map((workspace) => workspace.id);
    for (const workspaceId of workspaceIds)
      await run(context, workspaceId, [
        Workspace.actions.updateAgent({
          id,
          expiresAt: held.expiresAt,
          at: stamp,
        }),
      ]);
  } else {
    if (grants.length === 0)
      fail("INVALID_INPUT", "Pick at least one workspace for the agent.");
    workspaceIds = grants.map((grant) => grant.workspaceId);
    if (new Set(workspaceIds).size !== workspaceIds.length)
      fail("INVALID_INPUT", "Name each workspace once.");
    for (const grant of grants) {
      const workspace = await grantable(context, grant);
      if (workspace.state.agents.some((agent) => agent.appKey === pairing.did))
        fail("DUPLICATE_AGENT_KEY", "This agent key is already registered.");
    }
    const held = await requireDelegation(
      delegation,
      pairing.member,
      pairing.did,
    );
    id = context.ids.id();
    for (const grant of grants)
      await run(context, grant.workspaceId, [
        Workspace.actions.registerAgent({
          entry: {
            id,
            label: pairing.label,
            appKey: pairing.did,
            onBehalfOf: pairing.member,
            access: grant.access,
            mayPostToGitHub: grant.mayPostToGitHub,
            client: pairing.client,
            defaultProjectId: grant.defaultProjectId ?? null,
            projectIds: grant.projectIds ? [...grant.projectIds] : null,
            createdAt: stamp,
            expiresAt: held.expiresAt,
            revokedAt: null,
          },
          at: stamp,
        }),
      ]);
  }
  await markApproved(db, pairing.id, id);
  const infos = [];
  for (const workspaceId of workspaceIds) {
    const after = await workspaceOf(context, workspaceId);
    const agent = after.state.agents.find((entry) => entry.id === id);
    if (agent) infos.push(agentInfo(agent));
  }
  return infos;
}

/**
 * `grantAgent`: lets one of the caller's agents work in another workspace
 * of this Switchboard, or changes what it may do in one it works in. The
 * key's Renown delegation names the member, not a workspace, so a new
 * workspace needs no new approval, only a delegation Renown still holds.
 */
export async function grantAgent(
  context: AdminContext,
  input: { agentId: string; grant: AgentGrant },
  delegation: Delegation,
) {
  await requireServer(context);
  const { grant } = input;
  const source = await ownAgent(context, input.agentId);
  const workspace = await grantable(context, grant);
  const stamp = at(context);
  const existing = workspace.state.agents.find(
    (agent) => agent.id === source.id || agent.appKey === source.appKey,
  );
  if (existing) {
    if (
      existing.onBehalfOf !== context.caller ||
      existing.appKey !== source.appKey
    )
      fail("DUPLICATE_AGENT_KEY", "This agent key is already registered.");
    if (existing.revokedAt)
      fail(
        "AGENT_REVOKED",
        `This agent was removed from ${workspace.state.name}. Pair a new agent to work there.`,
      );
    await run(context, grant.workspaceId, [
      Workspace.actions.updateAgent({
        id: existing.id,
        access: grant.access,
        mayPostToGitHub: grant.mayPostToGitHub,
        defaultProjectId: grant.defaultProjectId ?? null,
        projectIds: grant.projectIds ? [...grant.projectIds] : null,
        at: stamp,
      }),
    ]);
  } else {
    const held = await requireDelegation(
      delegation,
      context.caller,
      source.appKey,
    );
    await run(context, grant.workspaceId, [
      Workspace.actions.registerAgent({
        entry: {
          id: source.id,
          label: source.label,
          appKey: source.appKey,
          onBehalfOf: context.caller,
          access: grant.access,
          mayPostToGitHub: grant.mayPostToGitHub,
          client: source.client ?? null,
          defaultProjectId: grant.defaultProjectId ?? null,
          projectIds: grant.projectIds ? [...grant.projectIds] : null,
          createdAt: stamp,
          expiresAt: held.expiresAt,
          revokedAt: null,
        },
        at: stamp,
      }),
    ]);
  }
  const after = await workspaceOf(context, grant.workspaceId);
  const agent = after.state.agents.find((entry) => entry.id === source.id);
  if (!agent)
    fail("AGENT_NOT_FOUND", "This agent isn't registered in the workspace.");
  return agentInfo(agent);
}

/**
 * `revokeAgent`: the agent's member or an admin, in one workspace.
 * `REVOKE_AGENT`, then the agent's prepared batches there go; the resolver
 * refuses its cached credential.
 */
export async function revokeAgent(
  context: AdminContext,
  input: { workspaceId: string; agentId: string },
) {
  const workspace = await requireRole(context, input.workspaceId, "MEMBER");
  await requireServer(context);
  const agent = workspace.state.agents.find(
    (entry) => entry.id === input.agentId,
  );
  if (!agent)
    fail("AGENT_NOT_FOUND", "This agent isn't registered in the workspace.");
  if (agent.onBehalfOf !== context.caller && RANK[workspace.role] < RANK.ADMIN)
    forbidden("ADMIN");
  if (!agent.revokedAt)
    await run(context, input.workspaceId, [
      Workspace.actions.revokeAgent({ id: agent.id, at: at(context) }),
    ]);
  await agentRevokedIn(agent.appKey, input.workspaceId);
  return agent;
}

/** `agents`: the workspace's agents, for a member of it. */
export async function workspaceAgents(
  context: AdminContext,
  workspaceId: string,
) {
  const workspace = await requireRole(context, workspaceId, "GUEST");
  return workspace.state.agents.map(agentInfo);
}
