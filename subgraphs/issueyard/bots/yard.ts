/**
 * The workspace as a bot of another app may see it. Everything is read in the
 * name of the bot's owner, and then held to two rules of Issueyard:
 *
 * - everybody who reads the answer has a role in the workspace, by the
 *   rosters as the Switchboard itself reads them (`rosterMembers`);
 * - only what lies in the workspace's own drive counts. A restricted project
 *   has a drive of its own, which some members can't open, so nothing of it
 *   is told anywhere, not even that it is there.
 */
import {
  memberLabel,
  shortAddress,
} from "../../../document-models/shared/handles.js";
import {
  FROM_OUTSIDE,
  webhookOf,
} from "../../../document-models/shared/webhook-label.js";
import {
  issueRef,
  type IssueState,
  type ProjectRecord,
  type ProjectState,
  type WorkspaceRecord,
  type WorkspaceState,
} from "../../../processors/agent-gateway/index.js";
import { botOf, RANK, type Role } from "../admin.js";
import { rosterMembers, type RosterOperation } from "../roster-sync.js";
import { Refusal, type BotContext, type Values } from "./agreement.js";

export const WORKSPACE = "issueyard/workspace";
export const PROJECT = "issueyard/project";
export const ISSUE = "issueyard/issue";
export const PLAN = "issueyard/plan";
export const INITIATIVE = "issueyard/initiative";
export const VIEW = "issueyard/view";
export const DASHBOARD = "issueyard/dashboard";

const PLURAL: Record<string, string> = {
  [WORKSPACE]: "the workspace",
  [PROJECT]: "projects",
  [ISSUE]: "issues",
  [PLAN]: "plans",
  [INITIATIVE]: "initiatives",
  [VIEW]: "views",
  [DASHBOARD]: "dashboards",
};

export type Project = ProjectRecord & { changedAt: string };
export type Issue = {
  id: string;
  state: IssueState;
  project: Project;
  /** `API-12`, or `API-·k3f9` until its number is there. */
  key: string;
};

export type Yard = {
  workspace: WorkspaceRecord;
  /** The projects in the workspace's own drive, archived ones included. */
  projects: Project[];
  roles: ReadonlyMap<string, Role>;
  owner: string;
};

/**
 * Nobody can choose these in the bot's settings, since some are private. The
 * shared ones only sort issues: whoever may see issues may see and make them.
 */
export const SORTS_ISSUES: readonly string[] = [VIEW, DASHBOARD];

export const isOpen = ({ types }: BotContext, type: string) =>
  types?.includes(SORTS_ISSUES.includes(type) ? ISSUE : type) ?? true;

/** An admin of the chat chooses what the bot sees; the rest it can't tell of. */
export function needs(ctx: BotContext, ...types: string[]): void {
  const closed = types.filter((type) => !isOpen(ctx, type));
  if (closed.length > 0)
    throw new Refusal(
      `The bot wasn't given ${closed.map((type) => PLURAL[type]).join(" and ")} of Issueyard. An admin of the chat can open that in the bot's settings.`,
    );
}

/** Made once for a question; a failure isn't kept. */
export function once<T>(
  { memory }: BotContext,
  what: string,
  make: () => Promise<T>,
): Promise<T> {
  const key = `issueyard:${what}`;
  const known = memory.get(key) as Promise<T> | undefined;
  if (known) return known;
  const made = make();
  memory.set(key, made);
  made.catch(() => memory.delete(key));
  return made;
}

/** With nothing remembered: what a change goes by is read anew. */
export const afresh = <Ctx extends BotContext>(ctx: Ctx): Ctx => ({
  ...ctx,
  memory: new Map<string, unknown>(),
});

export type Stored = {
  id: string;
  documentType: string;
  state: { global?: unknown };
  lastModifiedAtUtcIso: string;
};

/** A document the owner can read; undefined for one that is gone or closed. */
export const documentOf = (ctx: BotContext, id: string) =>
  once(ctx, `document:${id}`, async () => {
    try {
      const { document } = (await ctx.ask(
        null,
        `query IssueyardDocument($id: String!) {
          document(idOrSlug: $id) {
            document { id documentType state lastModifiedAtUtcIso }
          }
        }`,
        { id },
      )) as { document: { document: Stored } | null };
      return document?.document;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      if (/not found|forbidden|permission|denied/i.test(why)) return undefined;
      throw error;
    }
  });

const MOST_AT_ONCE = 50;

const manyIds = (ids: readonly string[]) => ({
  given: ids.map((_, at) => `$id${at}: ID!`).join(", "),
  values: Object.fromEntries(ids.map((id, at) => [`id${at}`, id])),
});

/** The ones among these that the drive lists as its files. */
async function filesOf(
  ctx: BotContext,
  ids: readonly string[],
): Promise<Set<string>> {
  const { given, values } = manyIds(ids);
  const nodes = await ctx.ask(
    null,
    `query IssueyardNodes($driveId: ID!, ${given}) {
      ${ids.map((_, at) => `n${at}: driveNode(driveId: $driveId, id: $id${at}) { ... on DriveFileNode { id } }`).join("\n")}
    }`,
    { driveId: ctx.driveId, ...values },
  );
  return new Set(
    ids.filter(
      (id, at) => (nodes[`n${at}`] as { id?: string } | null)?.id === id,
    ),
  );
}

/** What a Switchboard says that keeps no list of a drive's files, as the desktop app's. */
const NO_NODES = /Drive node queries are unavailable/;

type Edge = { sourceId: string; relationshipType: string };

/** How a drive holds a file, by who wrote it down. */
const FILED = ["child", "drive/child"];

/** What a Switchboard says of an id that has no document, instead of nothing. */
const NO_DOCUMENT = /Document not found: ([\w-]+)/g;

/**
 * The same by the documents above each: a drive is its files' parent. An id
 * without a document, such as that of an issue about to be made, is left out
 * and the others are asked for again.
 */
async function childrenOf(
  ctx: BotContext,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { given, values } = manyIds(ids);
  let parents: Record<string, { items: Edge[] } | null>;
  try {
    parents = (await ctx.ask(
      null,
      `query IssueyardParents(${given.replaceAll("ID!", "String!")}) {
        ${ids.map((_, at) => `n${at}: documentIncomingRelationshipEdges(targetIdOrSlug: $id${at}) { items { sourceId relationshipType } }`).join("\n")}
      }`,
      values,
    )) as typeof parents;
  } catch (error) {
    const gone = [...String(error).matchAll(NO_DOCUMENT)].map(([, id]) => id);
    const left = ids.filter((id) => !gone.includes(id));
    if (left.length === ids.length) throw error;
    return childrenOf(ctx, left);
  }
  return new Set(
    ids.filter((_, at) =>
      parents[`n${at}`]?.items.some(
        ({ sourceId, relationshipType }) =>
          sourceId === ctx.driveId && FILED.includes(relationshipType),
      ),
    ),
  );
}

/** Which of these documents lie in the drive the bot was let into. */
export async function lyingHere(
  ctx: BotContext,
  ids: readonly string[],
): Promise<Set<string>> {
  const known = await once(ctx, "lying", () =>
    Promise.resolve(new Map<string, boolean>()),
  );
  const wanted = [...new Set(ids)].filter((id) => !known.has(id));
  for (let from = 0; from < wanted.length; from += MOST_AT_ONCE) {
    const some = wanted.slice(from, from + MOST_AT_ONCE);
    const here = await filesOf(ctx, some).catch((error: unknown) => {
      if (!NO_NODES.test(String(error))) throw error;
      return childrenOf(ctx, some);
    });
    for (const id of some) known.set(id, here.has(id));
  }
  return new Set(ids.filter((id) => known.get(id)));
}

/** A document of this drive, of this type. */
async function lyingDocument<T>(
  ctx: BotContext,
  id: string,
  type: string,
): Promise<{ state: T; changedAt: string } | undefined> {
  if (!(await lyingHere(ctx, [id])).has(id)) return undefined;
  const document = await documentOf(ctx, id);
  return document?.documentType === type
    ? {
        state: document.state.global as T,
        changedAt: document.lastModifiedAtUtcIso,
      }
    : undefined;
}

const NO_WORKSPACE =
  "This drive holds no Issueyard workspace that a bot can read. The drive of a restricted project is closed to bots.";

async function workspaceOf(ctx: BotContext): Promise<WorkspaceRecord> {
  const { findDocuments } = (await ctx.ask(
    null,
    `query IssueyardWorkspaces {
      findDocuments(search: { type: "${WORKSPACE}" }, paging: { limit: 200 }) {
        items { id }
      }
    }`,
  )) as { findDocuments: { items: { id: string }[] } };
  const ids = findDocuments.items.map(({ id }) => id);
  for (const id of await lyingHere(ctx, ids)) {
    const found = await lyingDocument<WorkspaceState>(ctx, id, WORKSPACE);
    if (found?.state.slug) return { ...found.state, id, driveId: ctx.driveId };
  }
  throw new Refusal(NO_WORKSPACE);
}

const ROSTERS = [
  ["owners", "OWNER"],
  ["admins", "ADMIN"],
  ["members", "MEMBER"],
  ["guests", "GUEST"],
] as const satisfies [string, Role][];

/** All operations of a document's shared part, from `since` on. */
export async function operationsOf<T>(
  ctx: BotContext,
  id: string,
  since?: string,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | null = null;
  do {
    const { documentOperations: page } = (await ctx.ask(
      null,
      `query IssueyardOperations($id: String!, $since: String, $cursor: String) {
        documentOperations(
          filter: { documentIdOrSlug: $id, scopes: ["global"], timestampFrom: $since }
          paging: { limit: 200, cursor: $cursor }
        ) {
          items {
            error deniedReason timestampUtcMs
            action { id type input context { signer { user { address } app { key } } } }
          }
          hasNextPage cursor
        }
      }`,
      { id, since: since ?? null, cursor },
    )) as {
      documentOperations: {
        items: T[];
        hasNextPage: boolean;
        cursor: string | null;
      };
    };
    all.push(...page.items);
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return all;
}

/** Everybody's highest role. A roster that can't be read gives nobody one. */
async function rolesOf(
  ctx: BotContext,
  workspace: WorkspaceRecord,
): Promise<Map<string, Role>> {
  const roles = new Map<string, Role>();
  const rosters = await Promise.all(
    ROSTERS.map(async ([name, role]) => {
      const operations = await operationsOf<RosterOperation>(
        ctx,
        workspace.rosters[name],
      );
      return { role, members: rosterMembers(operations, botOf(workspace)) };
    }),
  );
  for (const { role, members } of rosters)
    for (const address of members)
      if (!roles.has(address)) roles.set(address, role);
  return roles;
}

async function projectsOf(
  ctx: BotContext,
  workspace: WorkspaceRecord,
): Promise<Project[]> {
  const listed = workspace.projects.filter(
    ({ driveId, restricted }) => driveId === ctx.driveId && !restricted,
  );
  await lyingHere(
    ctx,
    listed.map(({ projectId }) => projectId),
  );
  const found = await Promise.all(
    listed.map(async ({ projectId: id }) => {
      const project = await lyingDocument<ProjectState>(ctx, id, PROJECT);
      return project?.state.key &&
        !project.state.restricted &&
        project.state.workspaceId === workspace.id
        ? [{ ...project.state, id, changedAt: project.changedAt }]
        : [];
    }),
  );
  return found.flat().sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** The workspace, once everybody who reads the answer has a role in it. */
export async function yardOf(ctx: BotContext): Promise<Yard> {
  const yard = await once(ctx, "yard", async () => {
    const workspace = await workspaceOf(ctx);
    const [roles, projects] = await Promise.all([
      rolesOf(ctx, workspace),
      projectsOf(ctx, workspace),
    ]);
    return { workspace, projects, roles, owner: ctx.readers[0] ?? "" };
  });
  if (!yard.roles.has(yard.owner))
    throw new Refusal(
      "Whoever this bot belongs to isn't in this Issueyard workspace, so the bot can't look into it.",
    );
  if (!ctx.readers.every((reader) => yard.roles.has(reader)))
    throw new Refusal(
      "Not everybody who can read this conversation is in the Issueyard workspace, so nothing of it is told here. Ask where only its members can read.",
    );
  return yard;
}

/** Whether somebody has this role or a higher one. */
export const holds = ({ roles }: Yard, who: string, least: Role) => {
  const role = roles.get(who);
  return role !== undefined && RANK[role] >= RANK[least];
};

// ---- What things are called ----

/** What a person is called: in the workspace, else in the chat. */
export async function namesFor(ctx: BotContext, { workspace, roles }: Yard) {
  const known = new Map(
    workspace.members.map((member) => [member.address, member] as const),
  );
  const chat = await once(ctx, "chat names", () =>
    // Somebody who was added and never came here has a role and no name.
    ctx.names([...new Set([...known.keys(), ...roles.keys(), ...ctx.readers])]),
  );
  return (address: string | null | undefined): string => {
    if (!address) return "somebody";
    const lower = address.toLowerCase();
    const member = known.get(lower);
    const label = member && memberLabel(member);
    // Without a name of their own, people know them by the chat's.
    if (label && label !== shortAddress(member.address)) return label;
    return (
      chat.get(lower) ??
      label ??
      (roles.has(lower) ? "somebody without a name yet" : "somebody who left")
    );
  };
}

type Actor = {
  address?: string | null;
  appKey?: string | null;
  label?: string | null;
  githubLogin?: string | null;
};

/** Who did something. Of an agent only whose it is: its name can hold a computer's. */
export async function actorsFor(ctx: BotContext, yard: Yard) {
  const { agents, switchboard, formerSwitchboards } = yard.workspace;
  const name = await namesFor(ctx, yard);
  const own = new Set([
    switchboard.appKey,
    ...formerSwitchboards.map(({ appKey }) => appKey),
  ]);
  return (actor: Actor | null | undefined): string => {
    if (!actor) return "somebody";
    const webhook = webhookOf(actor, [switchboard, ...formerSwitchboards]);
    if (webhook !== null) return `the webhook ${webhook} ${FROM_OUTSIDE}`;
    const agent = agents.find(({ appKey }) => appKey === actor.appKey);
    if (agent) return `an agent of ${name(agent.onBehalfOf)}`;
    if (actor.githubLogin) return `@${actor.githubLogin} on GitHub`;
    if (actor.appKey && own.has(actor.appKey))
      return actor.label || "Issueyard";
    if (actor.address)
      return actor.label
        ? `${name(actor.address)} (${actor.label})`
        : name(actor.address);
    return actor.label || "somebody";
  };
}

const listed = (names: readonly string[]) => names.join(", ") || "none";

/** A project by its key, its name or its id. */
export function projectIn({ projects }: Yard, ref: string): Project {
  const text = ref.trim();
  const lower = text.toLowerCase();
  const found =
    projects.find(
      ({ id, key }) => id === text || key.toLowerCase() === lower,
    ) ?? projects.filter(({ name }) => name.toLowerCase() === lower).at(0);
  if (!found)
    throw new Refusal(
      `There is no project “${text.slice(0, 80)}” that a bot can see. There are: ${listed(projects.filter(({ archivedAt }) => !archivedAt).map(({ key, name }) => `${key} (${name})`))}.`,
    );
  return found;
}

/** A member by name, handle, GitHub login or what the chat calls them. */
export async function memberIn(ctx: BotContext, yard: Yard, ref: string) {
  const text = ref.trim().replace(/^@/, "");
  const lower = text.toLowerCase();
  const { members } = yard.workspace;
  const chat = await ctx.names(members.map(({ address }) => address));
  const ways: ((member: (typeof members)[number]) => boolean)[] = [
    ({ address, handle }) =>
      address === lower || handle.toLowerCase() === lower,
    ({ displayName }) => displayName?.toLowerCase() === lower,
    ({ address }) => chat.get(address)?.toLowerCase() === lower,
    ({ githubLogin }) => githubLogin?.toLowerCase() === lower,
  ];
  for (const way of ways) {
    const found = members.filter(
      (member) => yard.roles.has(member.address) && way(member),
    );
    if (found.length === 1) return found[0];
    if (found.length > 1)
      throw new Refusal(
        `More than one member is called “${text.slice(0, 80)}”. Say it by handle: ${listed(found.map(({ handle }) => `@${handle}`))}.`,
      );
  }
  const name = await namesFor(ctx, yard);
  const all = members.filter(({ address }) => yard.roles.has(address));
  const some = all.slice(0, 20).map(({ address }) => name(address));
  throw new Refusal(
    `Nobody in the workspace is called “${text.slice(0, 80)}”. There are: ${listed(some)}${all.length > 20 ? " and others" : ""}.`,
  );
}

/** An issue of an open project by its document. */
export async function issueById(
  ctx: BotContext,
  yard: Yard,
  id: string,
): Promise<Issue | undefined> {
  const found = await lyingDocument<IssueState>(ctx, id, ISSUE);
  const project = yard.projects.find(
    (one) => one.id === found?.state.projectId,
  );
  return found && project
    ? {
        id,
        state: found.state,
        project,
        key: issueRef(project.key, found.state.number, id),
      }
    : undefined;
}

export async function resolved(ctx: BotContext, yard: Yard, ref: string) {
  const { resolveRef } = (await ctx.ask(
    "issueyard",
    `query IssueyardRef($workspaceId: PHID!, $ref: String!) {
      resolveRef(workspaceId: $workspaceId, ref: $ref) { kind issueId planId }
    }`,
    { workspaceId: yard.workspace.id, ref: ref.slice(0, 500) },
  )) as {
    resolveRef: { kind: string; issueId: string | null; planId: string | null };
  };
  return resolveRef;
}

/**
 * An issue by its key, or by its id. One in a restricted project is answered
 * like one that doesn't exist.
 */
export async function issueIn(
  ctx: BotContext,
  yard: Yard,
  ref: string,
): Promise<Issue> {
  const text = ref.trim();
  const { kind, issueId } = await resolved(ctx, yard, text);
  const id = kind === "DELETED" ? null : issueId;
  // The index can be a moment behind; an id is good without it.
  const found = await issueById(ctx, yard, id ?? text);
  if (!found)
    throw new Refusal(
      `There is no issue “${text.slice(0, 60)}” that a bot can see. Issues are named by their key, such as API-12.`,
    );
  return found;
}

/** Further than any chain of sub-issues that Issueyard leaves standing. */
const MOST_WALKED = 10;

/** An issue and those it lies under, the nearest first. */
export async function levelsAbove(
  ctx: BotContext,
  yard: Yard,
  issue: Issue,
): Promise<string[]> {
  const ids: string[] = [];
  let one: Issue | undefined = issue;
  while (one && !ids.includes(one.id) && ids.length < MOST_WALKED) {
    ids.push(one.id);
    one = one.state.parentId
      ? await issueById(ctx, yard, one.state.parentId)
      : undefined;
  }
  return ids;
}

/** The ids of what lies under an issue, level by level. */
export async function idsBelow(
  ctx: BotContext,
  yard: Yard,
  issue: Issue,
  /** Archived ones too, and what lies under them. */
  archived = false,
): Promise<string[][]> {
  const levels: string[][] = [];
  const seen = new Set([issue.id]);
  let parents = [issue.id];
  while (parents.length > 0 && levels.length < MOST_WALKED) {
    const next: string[] = [];
    // The index takes up to 100 at once.
    for (let from = 0; from < parents.length; from += 100) {
      const { issueChildren } = (await askIndex(
        ctx,
        `query IssueyardBelow($workspaceId: PHID!, $ids: [PHID!]!, $archived: Boolean!) {
          issueChildren(workspaceId: $workspaceId, parentIds: $ids, includeArchived: $archived) { id }
        }`,
        {
          workspaceId: yard.workspace.id,
          ids: parents.slice(from, from + 100),
          archived,
        },
      )) as { issueChildren: { id: string }[] };
      for (const { id } of issueChildren) if (!seen.has(id)) next.push(id);
      for (const id of next) seen.add(id);
    }
    if (next.length > 0) levels.push(next);
    parents = next;
  }
  return levels;
}

/** How many sub-issues right under an issue are still open. */
export async function openBelow(ctx: BotContext, yard: Yard, issue: Issue) {
  const { issueChildren } = (await askIndex(
    ctx,
    `query IssueyardOpenBelow($workspaceId: PHID!, $ids: [PHID!]!) {
      issueChildren(workspaceId: $workspaceId, parentIds: $ids) { statusCategory }
    }`,
    { workspaceId: yard.workspace.id, ids: [issue.id] },
  )) as { issueChildren: { statusCategory: string }[] };
  return issueChildren.filter(
    ({ statusCategory }) =>
      statusCategory !== "COMPLETED" && statusCategory !== "CANCELED",
  ).length;
}

/** How many levels an issue has with its sub-issues: 1 without any. */
export const levelsBelow = async (ctx: BotContext, yard: Yard, issue: Issue) =>
  Math.min((await idsBelow(ctx, yard, issue)).length + 1, MOST_WALKED);

export const statusOf = ({
  state,
  project,
}: Pick<Issue, "state" | "project">) =>
  project.statuses.find(({ id }) => id === state.statusId);

/** The issue index in the owner's name. */
export const askIndex = (ctx: BotContext, query: string, variables: Values) =>
  ctx.ask("issueyard", query, variables);
