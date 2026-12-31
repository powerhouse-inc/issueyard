/**
 * What a bot may change in Issueyard once a person allows it. Each change is
 * worked out twice in the same way: for the card that people say yes to, and
 * again when it is carried out, so that nothing else happens than what they
 * saw.
 *
 * The actions go to the reactor in the name of the bot's owner without a
 * signature, so the Switchboard signs them as the workspace's own bot. That
 * one may do everything, so the roles are held to here: `mayChange` for whom
 * the bot belongs to, `wasAllowed` for whoever said yes.
 */
import {
  deriveDocumentId,
  headNewDocument,
  type Action,
  type PHDocument,
} from "document-model";
import { generateKeyBetween } from "fractional-indexing";
import { createHash } from "node:crypto";
import { Initiative as InitiativeModel } from "../../../document-models/initiative/index.js";
import { Issue as IssueModel } from "../../../document-models/issue/index.js";
import { issuePolicy } from "../../../document-models/issue/policy.js";
import {
  ASSIGNEE_MAX,
  datesInOrder,
  TITLE_MAX,
  titleOf,
} from "../../../document-models/issue/v2/rules.js";
import type {
  Policy,
  RosterIds,
} from "../../../document-models/shared/policy.js";
import { ACTOR_LABEL_MAX } from "../../../document-models/shared/rules.js";
import { sentence } from "../../../processors/agent-gateway/errors.js";
import { postingDenial } from "../../../processors/agent-gateway/index.js";
import type {
  AgentRecord,
  StatusRecord,
} from "../../../processors/agent-gateway/index.js";
import {
  type Behind,
  noteBehind,
  workspaceMoving,
} from "../../../processors/shared/index.js";
import type { Role } from "../admin.js";
import { givenFor } from "./given.js";
import { savedIn, savedOf } from "./saved.js";
import {
  Refusal,
  type Answer,
  type BotChange,
  type BotContext,
  type CardLine,
  type ChangeContext,
  type Done,
  type Plan,
  type Reached,
  type Values,
} from "./agreement.js";
import {
  cycleIn,
  dayIn,
  labelsIn,
  list,
  parameters,
  PRIORITIES,
  statusIn,
  str,
  strings,
  text,
} from "./tools.js";
import {
  afresh,
  askIndex,
  holds,
  ISSUE,
  issueById,
  issueIn,
  levelsAbove,
  levelsBelow,
  openBelow,
  lyingHere,
  memberIn,
  namesFor,
  INITIATIVE,
  needs,
  operationsOf,
  PROJECT,
  projectIn,
  statusOf,
  yardOf,
  type Issue,
  type Project,
  type Yard,
} from "./yard.js";

/** What a change comes to, worked out but not done. */
export type Worked = {
  title: string;
  lines: CardLine[];
  /** The document that changes; null when something is added to the drive. */
  on: { id: string } | null;
  /** The others that change with it. */
  with?: readonly { id: string }[];
  /** What it goes by, besides what the lines show. */
  from: unknown;
  /** What was chosen while planning, and is to stay so when it is carried out. */
  chosen?: Values;
  carryOut(ctx: Carrying, at: string): Promise<Done>;
};

type SentAction = Pick<
  Action,
  "id" | "type" | "input" | "scope" | "timestampUtcMs"
>;

type Job = {
  status: string;
  error?: unknown;
  result?: { actions?: { kind: string; code?: string }[] } | null;
};

/** The way to the reactor, whose Switchboard signs what comes through it. */
export type Writer = {
  add(document: PHDocument, driveId: string): Promise<unknown>;
  execute(id: string, actions: SentAction[]): Promise<Job>;
};

/** What adding and changing take: the bots' (`throughChat`), or a webhook's. */
export type WriteContext = BotContext & {
  writer: Writer;
  /** The same however often one change is carried out. */
  changeId: string;
};

export type Carrying = ChangeContext & WriteContext;

/** While it is planned there is no id yet; a repeat finds its own work by it. */
export type Working = BotContext & Partial<Pick<WriteContext, "changeId">>;

export type Kind = Omit<BotChange, "plan" | "run" | "may"> & {
  /** The role it takes in Issueyard. */
  least: Role;
  /** Where an admin does it in the app; for what only admins may. */
  where?: string;
  /** The types an admin of the chat has to have opened; projects and issues if left out. */
  types?: readonly string[];
  work(args: Values, ctx: Working, yard: Yard): Promise<Worked>;
  /** Ends what a stop left, once the first document has its change. */
  again?(args: Values, ctx: Carrying, yard: Yard): Promise<Done>;
};

/** All that carrying it out needs, as JSON. */
type Todo = {
  args: Values;
  basis: string;
  /** When it was planned; a new document's id is made from it too. */
  at: string;
  on: string | null;
};

const MOST_TITLE = 120;
export const MOST_IN_A_LINE = 2_000;
const MOST_PIECES = 10;
/** Power Chat takes no card with more, and none with a longer change. */
const MOST_LINES = 30;
const MOST_TODO = 200_000;
export const MOST_ISSUES = 25;
/** An issue takes 20,000 letters; the rest is for who asked. */
const MOST_COMMENT = 18_000;
const MOST_MENTIONED = 10;
/** From an issue without a parent down to the deepest one under it. */
const MOST_LEVELS = 8;
const NUMBER_WAIT_MS = 6_000;
/** How long another server gets that carries out the same change. */
const OTHER_WAIT_MS = 5_000;
/** How far its clock may be off. */
const CLOCKS_MS = 600_000;
/** More actions than any change sends to one document. */
const MOST_ACTIONS = 200;

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** An id that is the same however often one change is carried out. */
export function idFrom(changeId: string, name: string): string {
  const hex = hash([changeId, name]);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// ---- Who may ----

const NOT_OURS =
  "This workspace lives at another address, and only there its issues get their numbers. A bot can look into it here, but not change anything.";

type ServerInfo = { appKey: string; trustedTeamMode: boolean };

const serverOf = async (ctx: BotContext) =>
  (
    (await askIndex(
      ctx,
      "query IssueyardServer { serverInfo { appKey trustedTeamMode } }",
      {},
    )) as { serverInfo: ServerInfo }
  ).serverInfo;

async function mayChange(
  ctx: BotContext,
  yard: Yard,
  { least, where }: Pick<Kind, "least" | "where">,
) {
  const { workspace, owner } = yard;
  if ((await serverOf(ctx)).appKey !== workspace.switchboard.appKey)
    throw new Refusal(NOT_OURS);
  if (workspaceMoving(workspace.id))
    throw new Refusal(
      "This workspace is just moving to another address. Try again when it is there.",
    );
  if (holds(yard, owner, least)) return;
  throw new Refusal(
    least === "ADMIN"
      ? `Only admins and owners of the Issueyard workspace can do that. Whoever this bot belongs to is neither, so the bot can't do it for anybody. One of them does it in Issueyard: ${where ?? "in its settings"}.`
      : "Whoever this bot belongs to is a guest in the Issueyard workspace. Guests can read and comment, but not change anything, so the bot can't either.",
  );
}

/** The people of this chat who have that name in it. */
async function called(ctx: BotContext, name: string): Promise<string[]> {
  const names = await ctx.names(ctx.readers);
  return ctx.readers.filter(
    (reader) => names.get(reader) === name || reader === name.toLowerCase(),
  );
}

/** The chat lets whoever can write to the drive say yes; Issueyard has guests too. */
async function wasAllowed(ctx: ChangeContext, yard: Yard, least: Role) {
  const people = await called(ctx, ctx.by.decided);
  if (
    people.length === 0 ||
    !people.every((person) => holds(yard, person, least))
  )
    throw new Refusal(
      `Nothing was changed: ${ctx.by.decided} may not change this in Issueyard, so ${least === "ADMIN" ? "an admin or owner of the workspace" : "somebody else"} has to allow it.`,
    );
}

/** On one line, and without signs that turn what follows around. */
export const oneLine = (value: unknown) =>
  str(value)
    .replace(/[\p{Cc}\s\u202A-\u202E\u2066-\u2069]+/gu, " ")
    .trim();

/** Whether there is anything to see in a name. */
export const isSeen = (name: string) =>
  /[^\p{C}\p{Z}\p{M}\u{FFFD}]/u.test(name);

export const plainName = (name: string) =>
  name.replace(/[\p{C}\s`*_[\]<>@]+/gu, " ").trim();
export const throughBot = ({ by }: ChangeContext) =>
  `through the bot ${plainName(by.bot)}`;
export const labelled = (words: string) => words.slice(0, ACTOR_LABEL_MAX);

/**
 * Whom an issue is by: whoever asked, or let it happen, if they could have
 * added it themselves, and else whoever answers for the bot.
 */
export async function creatorOf(ctx: ChangeContext, yard: Yard) {
  for (const name of [ctx.by.asker, ctx.by.decided]) {
    const people = await called(ctx, name);
    if (people.length === 1 && holds(yard, people[0], "MEMBER"))
      return {
        address: people[0],
        label: labelled(
          name === ctx.by.asker
            ? throughBot(ctx)
            : `${throughBot(ctx)}, asked by ${plainName(ctx.by.asker)}`,
        ),
      };
  }
  return {
    address: yard.owner,
    label: labelled(`${throughBot(ctx)}, asked by ${plainName(ctx.by.asker)}`),
  };
}

// ---- Cards ----

export const short = (words: string, most: number) =>
  words.length > most ? `${words.slice(0, most - 1).trimEnd()}…` : words;
export const quoted = (words: string, most: number) =>
  `“${short(words, most)}”`;
export const cardTitle = (before: string, title: string, after = "") =>
  `${before}${quoted(title, MOST_TITLE - before.length - after.length - 2)}${after}`;

/** A long text over several lines: a card shows all of it or isn't made. */
export function pieces(label: string, words: string): CardLine[] {
  const lines: CardLine[] = [];
  for (let from = 0; from < words.length;) {
    const isSplit = /[\uD800-\uDBFF]/.test(
      words[from + MOST_IN_A_LINE - 1] ?? "",
    );
    const to = from + MOST_IN_A_LINE - (isSplit ? 1 : 0);
    lines.push({
      label: lines.length === 0 ? label : `${label} (${lines.length + 1})`,
      after: words.slice(from, to),
    });
    from = to;
  }
  if (lines.length > MOST_PIECES)
    throw new Refusal(
      `“${label}” can have up to ${(MOST_PIECES * MOST_IN_A_LINE).toLocaleString("en")} letters here.`,
    );
  return lines;
}

export const priorityIn = (value: unknown) => {
  const priority = str(value).toLowerCase() || "none";
  if (!PRIORITIES.includes(priority))
    throw new Refusal(`A priority is one of: ${PRIORITIES.join(", ")}.`);
  return priority.toUpperCase() as
    | "URGENT"
    | "HIGH"
    | "MEDIUM"
    | "LOW"
    | "NONE";
};

function titleIn(value: unknown): string {
  const title = titleOf(str(value).replace(/\s*[\r\n]+\s*/g, " "));
  if (title === null)
    throw new Refusal(`An issue needs a title of up to ${TITLE_MAX} letters.`);
  return title;
}

export const membersIn = async (
  ctx: BotContext,
  yard: Yard,
  refs: string[],
) => {
  const members = [];
  for (const ref of refs) members.push(await memberIn(ctx, yard, ref));
  return [...new Map(members.map((one) => [one.address, one])).values()];
};

export const notArchived = (project: Project) => {
  if (project.archivedAt)
    throw new Refusal(
      `The project ${project.key} is archived, so nothing in it changes.`,
    );
};

/** An issue that may be changed, with what GitHub keeps from bots. */
export async function changeable(ctx: BotContext, yard: Yard, ref: unknown) {
  const issue = await issueIn(ctx, yard, str(ref));
  notArchived(issue.project);
  if (issue.state.archivedAt)
    throw new Refusal(
      `${issue.key} is archived. Somebody has to restore it in Issueyard first; comments still work.`,
    );
  return issue;
}

/**
 * The Switchboard doesn't send what it signed itself to GitHub, so a change to
 * what is synced would only be here. The rules are the ones for an agent that
 * may not post.
 */
export function notOnGitHub(
  issue: Issue,
  fields: string[],
  status?: StatusRecord,
) {
  const denial = postingDenial({
    tool: "iy_issue_update",
    agent: {
      access: "ISSUES",
      mayPostToGitHub: false,
      revokedAt: null,
    } as unknown as AgentRecord,
    issue,
    project: issue.project,
    fields,
    status,
  });
  if (denial)
    throw new Refusal(
      `${issue.key} is synced with GitHub, where a bot can't write. Its title, description, labels and assignees, and whether it is closed, are changed in Issueyard or on GitHub.`,
    );
}

// ---- Carrying it out ----

const ONLY_ADMINS =
  "Nothing was changed: here only administrators may make changes for others, so a bot can look things up, but not change them.";

/**
 * A mutation of the reactor's. Issueyard's own host closes them to all but the
 * Switchboard's ADMINS (hosts/switchboard/plugins/reactor-writes.js).
 */
async function mutate(ctx: ChangeContext, mutation: string, values: Values) {
  try {
    return await ctx.change(null, mutation, values);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("write through the reactor subgraph")
    )
      throw new Refusal(ONLY_ADMINS);
    throw error;
  }
}

/** Refuses where writes are closed to a bot, before anything else is done. */
export async function mayWriteHere(ctx: ChangeContext): Promise<void> {
  try {
    await mutate(
      ctx,
      `mutation IssueyardMayWrite($jobs: [ExecutionJobInput!]!) {
        executeBatch(jobs: $jobs) { jobs { key } }
      }`,
      {
        // Whether somebody may write is asked for each document.
        jobs: [
          {
            key: "nothing",
            documentIdOrSlug: ctx.driveId,
            scope: "global",
            branch: "main",
            dependsOn: [],
            actions: [],
          },
        ],
      },
    );
  } catch (error) {
    // That there is nothing to do is no reason.
    if (error instanceof Refusal) throw error;
  }
}

const throughChat = (ctx: ChangeContext, by?: Behind): Writer => ({
  add: (document, driveId) =>
    mutate(
      ctx,
      `mutation IssueyardAdd($document: JSONObject!, $driveId: String!) {
        createDocument(document: $document, parentIdOrSlug: $driveId) { id }
      }`,
      { document, driveId },
    ),
  async execute(id, actions) {
    if (by)
      noteBehind(
        actions.map((one) => one.id),
        by,
      );
    const { executeBatch } = (await mutate(
      ctx,
      `mutation IssueyardChange($jobs: [ExecutionJobInput!]!) {
        executeBatch(jobs: $jobs) { jobs { key job { status result error } } }
      }`,
      {
        jobs: [
          {
            key: "change",
            documentIdOrSlug: id,
            scope: "global",
            branch: "main",
            dependsOn: [],
            actions,
          },
        ],
      },
    )) as { executeBatch: { jobs: { job: Job }[] } };
    return executeBatch.jobs[0].job;
  },
});

/** The ids of the actions that `send` sends under this name. */
export const actionIds = (changeId: string, name: string, count: number) =>
  Array.from({ length: count }, (_, at) => idFrom(changeId, `${name}/${at}`));

/**
 * Sends one document's actions. The reactor reports no error for an action it
 * didn't take, so each is looked at.
 */
export async function send(
  ctx: WriteContext,
  id: string,
  name: string,
  actions: Action[],
): Promise<void> {
  const start = Date.now();
  const ids = actionIds(ctx.changeId, name, actions.length);
  const job = await ctx.writer.execute(
    id,
    actions.map(({ type, input }, index) => ({
      type,
      input,
      id: ids[index],
      scope: "global",
      // The reactor applies them in the order of their times.
      timestampUtcMs: new Date(start + index).toISOString(),
    })),
  );
  const taken = job.result?.actions ?? [];
  const isTaken = ({ kind }: { kind: string }) => kind === "applied";
  if (
    job.status === "READ_READY" &&
    taken.length === actions.length &&
    taken.every(isTaken)
  )
    return;
  // The reactor takes no action twice, and no two jobs at one place.
  if (job.status !== "READ_READY" && (await othersSent(ctx, id, ids, start)))
    return;
  if (taken.some(isTaken)) throw onlyAPart();
  const refused = taken.find((one) => !isTaken(one));
  console.error("[issueyard] a bot's change wasn't taken", refused ?? job);
  throw new Refusal(
    refused?.code
      ? `Issueyard didn't take it. ${sentence(refused.code)}`
      : "Issueyard didn't take it. Look there before you ask again.",
  );
}

const onlyAPart = () =>
  new Refusal(
    "Issueyard took only a part of it. Look there before you ask for the rest.",
  );

/** Whether another server sent the very same meanwhile, all of it. */
async function othersSent(
  ctx: WriteContext,
  id: string,
  ids: readonly string[],
  start: number,
): Promise<boolean> {
  const since = new Date(start - CLOCKS_MS).toISOString();
  const until = Date.now() + OTHER_WAIT_MS;
  for (;;) {
    const applied = new Set(
      (await operationsOf<Sent>(ctx, id, since))
        .filter(wasTaken)
        .map(({ action }) => action.id),
    );
    if (ids.every((one) => applied.has(one))) return true;
    if (Date.now() > until || ctx.signal.aborted) return false;
    await pause(200);
  }
}

/** Puts a document into the drive, unless another server just did. */
export async function lay(ctx: WriteContext, document: PHDocument) {
  try {
    await ctx.writer.add(document, ctx.driveId);
  } catch (error) {
    if (!(error instanceof Error) || !/already exists/i.test(error.message))
      throw error;
    const { id } = document.header;
    const until = Date.now() + OTHER_WAIT_MS;
    while (!(await lyingHere(afresh(ctx), [id])).has(id)) {
      if (Date.now() > until || ctx.signal.aborted) throw error;
      await pause(200);
    }
  }
}

/** The first place of a status, as in the app; several added at once go one above the other. */
export async function topKey(
  ctx: BotContext,
  yard: Yard,
  project: Project,
  statusId: string,
  tops = new Map<string, string>(),
): Promise<string> {
  const column = `${project.id} ${statusId}`;
  const first =
    tops.get(column) ??
    ((
      await askIndex(
        ctx,
        `query IssueyardTop($workspaceId: PHID!, $projectId: PHID!, $statusId: OID!) {
          firstSortKey(workspaceId: $workspaceId, projectId: $projectId, statusId: $statusId)
        }`,
        {
          workspaceId: yard.workspace.id,
          projectId: project.id,
          statusId,
        },
      )
    ).firstSortKey as string | null);
  let key: string;
  try {
    key = generateKeyBetween(null, first);
  } catch {
    key = generateKeyBetween(null, null);
  }
  tops.set(column, key);
  return key;
}

type Model = Parameters<typeof headNewDocument>[0];
/** A type of document, with the policy that the app gives a new one. */
export type NewType = {
  type: string;
  model: unknown;
  policy: (rosters: RosterIds, bot: string) => Policy;
};

/** An empty document as the app makes one, with an id that a repeat has too. */
export async function newDocument(
  ctx: WriteContext,
  yard: Yard,
  { type, model, policy }: NewType,
  /** What it is called among those that this change makes. */
  name: string,
  title: string,
  at: string,
): Promise<PHDocument> {
  const [{ createDefaults }, { trustedTeamMode }] = await Promise.all([
    ctx.ask(
      null,
      `query IssueyardDefaults($driveId: String!, $type: String!) {
        createDefaults(parentIdOrSlug: $driveId, documentType: $type) {
          signaturePolicy protocolVersions
        }
      }`,
      { driveId: ctx.driveId, type },
    ) as Promise<{
      createDefaults: {
        signaturePolicy: "legacy" | "v2-required";
        protocolVersions: Record<string, number>;
      };
    }>,
    serverOf(ctx),
  ]);
  const { signaturePolicy, protocolVersions } = createDefaults;
  const nonce = idFrom(ctx.changeId, name);
  const document = headNewDocument(
    model as Model,
    { name: title, id: nonce },
    signaturePolicy,
    protocolVersions,
  ) as PHDocument;
  // Where the reactor enforces no policies, the app gives a document none.
  if (!trustedTeamMode) {
    const { rosters, switchboard } = yard.workspace;
    (document.state as { auth?: unknown }).auth = policy(
      rosters,
      switchboard.address ?? "",
    );
  }
  const { header } = document;
  const id =
    signaturePolicy === "legacy"
      ? nonce
      : deriveDocumentId({
          documentType: type,
          createdAtUtcIso: at,
          nonce,
          protocolVersions: header.protocolVersions ?? {},
        });
  return {
    ...document,
    header: {
      ...header,
      id,
      createdAtUtcIso: at,
      lastModifiedAtUtcIso: at,
      ...(signaturePolicy === "legacy"
        ? {}
        : { sig: { ...header.sig, nonce } }),
    },
  };
}

const AN_ISSUE = { type: ISSUE, model: IssueModel, policy: issuePolicy };

export const pause = (ms: number) =>
  new Promise((done) => setTimeout(done, ms));

/** The issues as they are once their numbers are there, or after a while. */
export async function numbered(
  ctx: BotContext,
  yard: Yard,
  ids: readonly string[],
): Promise<Issue[]> {
  const until = Date.now() + NUMBER_WAIT_MS;
  for (;;) {
    const now = afresh(ctx);
    const issues = (
      await Promise.all(ids.map((id) => issueById(now, yard, id)))
    ).filter((issue) => issue !== undefined);
    const isDone =
      issues.length === ids.length &&
      issues.every(({ state }) => state.number != null);
    if (isDone || Date.now() > until || ctx.signal.aborted) return issues;
    await pause(250);
  }
}

export const named = ({ id, key, state }: Issue) => ({
  id,
  title: `${key} ${state.title}`,
});

// ---- Adding issues ----

export type NewIssue = {
  project: Project;
  title: string;
  description: string;
  status: StatusRecord;
  priority: ReturnType<typeof priorityIn>;
  assignees: string[];
  labels: Project["labels"];
  startDate: string | null;
  dueDate: string | null;
  parent: Issue | null;
  /** Left out, it is the parent's, as in the app. */
  cycleId?: string | null;
};

/** What the app's own picker doesn't offer; the automation would take it off again. */
async function mayLieUnder(
  ctx: BotContext,
  yard: Yard,
  parent: Issue,
  project: Project,
  issue?: Issue,
) {
  if (!project.features.subIssues)
    throw new Refusal(`${project.key} has no sub-issues.`);
  if (parent.project.id !== project.id || parent.state.archivedAt)
    throw new Refusal(
      `${parent.key} can't have this as a sub-issue: it has to be in ${project.key} too, and not archived.`,
    );
  const above = await levelsAbove(ctx, yard, parent);
  if (issue && above.includes(issue.id))
    throw new Refusal(
      `${parent.key} can't have ${issue.key} as a sub-issue: it is ${issue.key} itself, or lies under it.`,
    );
  const below = issue ? await levelsBelow(ctx, yard, issue) : 1;
  if (above.length + below > MOST_LEVELS)
    throw new Refusal(
      `${parent.key} can't have this as a sub-issue: there would be more than ${MOST_LEVELS} levels.`,
    );
}

function projectFor(yard: Yard, ref: unknown): Project {
  if (str(ref)) return projectIn(yard, str(ref));
  const open = yard.projects.filter(({ archivedAt }) => !archivedAt);
  const usual = open.find(
    ({ id }) => id === yard.workspace.settings.defaultProjectId,
  );
  if (usual) return usual;
  if (open.length === 1) return open[0];
  throw new Refusal(
    open.length === 0
      ? "There is no project in Issueyard yet that an issue could go into."
      : `Say which project it goes into: ${open.map(({ key, name }) => `${key} (${name})`).join(", ")}.`,
  );
}

export async function newIssueFrom(
  args: Values,
  ctx: BotContext,
  yard: Yard,
  project = projectFor(yard, args.project),
): Promise<NewIssue> {
  notArchived(project);
  const parent = str(args.parent)
    ? await issueIn(ctx, yard, str(args.parent))
    : null;
  if (parent) await mayLieUnder(ctx, yard, parent, project);
  const assignees = await membersIn(ctx, yard, strings(args.assignees));
  if (assignees.length > ASSIGNEE_MAX)
    throw new Refusal(`An issue can have up to ${ASSIGNEE_MAX} assignees.`);
  const startDate = dayIn(args.start_date, "start_date");
  const dueDate = dayIn(args.due_date, "due_date");
  if (!datesInOrder(startDate, dueDate))
    throw new Refusal("An issue can't be due before it starts.");
  return {
    project,
    title: titleIn(args.title),
    description: str(args.description),
    status: statusIn(project, str(args.status) || "unstarted"),
    priority: priorityIn(args.priority),
    assignees: assignees.map(({ address }) => address),
    labels: [...new Set(labelsIn(project, strings(args.labels)))],
    startDate,
    dueDate,
    parent,
    cycleId: str(args.cycle)
      ? cycleIn(project, str(args.cycle)).id
      : (parent?.state.cycleId ?? null),
  };
}

export const cycleName = (project: Project, id: string | null | undefined) =>
  project.cycles.find((cycle) => cycle.id === id)?.name ?? "";

/** Which of its fields a card names, in the words of the app. */
export function fieldsOf(issue: NewIssue, name: (address: string) => string) {
  const { labels, parent } = issue;
  return [
    ["Status", issue.status.name],
    ["Priority", issue.priority.toLowerCase()],
    ["Assigned to", issue.assignees.map(name).join(", ")],
    ["Labels", labels.map((label) => label.name).join(", ")],
    ["Start", issue.startDate ?? ""],
    ["Due", issue.dueDate ?? ""],
    ["Cycle", cycleName(issue.project, issue.cycleId)],
    ["Sub-issue of", parent ? `${parent.key} ${parent.state.title}` : ""],
  ].filter(([, value]) => value !== "");
}

/** Issues of a list, a line for each. */
export const linesOf = (
  issues: readonly NewIssue[],
  name: (address: string) => string,
): CardLine[] =>
  issues.map((issue, index) => {
    const after = [
      issue.title,
      fieldsOf(issue, name)
        .map(([label, value]) => `${label}: ${value}`)
        .join(" · "),
      ...(issue.description ? [issue.description] : []),
    ].join("\n");
    if (after.length > MOST_IN_A_LINE)
      throw new Refusal(
        `${quoted(issue.title, 80)} has too long a description for a list. Add that one by itself.`,
      );
    return { label: `Issue ${index + 1}`, after };
  });

const publishes = ({ repositories }: Project) =>
  repositories.some(
    (one) =>
      one.isDefault && one.syncMode === "TWO_WAY" && one.publishNewIssues,
  );
const NOT_PUBLISHED = "Not published; a member can do that in Issueyard";

export const basisOf = (issue: NewIssue) => [
  issue.project.id,
  issue.status.id,
  issue.assignees,
  issue.labels.map(({ id }) => id),
  issue.cycleId,
  issue.parent && [
    issue.parent.id,
    issue.parent.state.cycleId,
    issue.parent.state.initiativeId,
  ],
];

export async function addAll(
  ctx: Carrying,
  yard: Yard,
  issues: readonly NewIssue[],
  at: string,
): Promise<Done> {
  const createdBy = await creatorOf(ctx, yard);
  // The first of a list ends up on top, so the last gets its place first.
  const tops = new Map<string, string>();
  const keys = new Map<NewIssue, string>();
  for (const issue of issues.toReversed())
    keys.set(
      issue,
      await topKey(ctx, yard, issue.project, issue.status.id, tops),
    );
  const ids: string[] = [];
  try {
    for (const [index, issue] of issues.entries())
      ids.push(await addOne(ctx, yard, issue, index, at, keys, createdBy));
  } catch (error) {
    if (ids.length === 0) throw error;
    const done = await numbered(ctx, yard, ids);
    throw new Refusal(
      `Only ${ids.length} of ${issues.length} were added: ${done.map(({ key }) => key).join(", ")}. The others weren't. Look into Issueyard before you ask for them again.`,
    );
  }
  const added = await numbered(ctx, yard, ids);
  const { text, isWhole } = addedSaid(ids, added);
  return {
    text,
    documents: added.map(named),
    ...(isWhole ? {} : { follow: { ids } }),
  };
}

/** An answer has 500 letters, and what is still to come or to do is last. */
export const MOST_SAID = 150;

function addedSaid(ids: readonly string[], added: readonly Issue[]) {
  const waiting =
    ids.length - added.filter(({ state }) => state.number != null).length;
  const isOne = ids.length === 1;
  const keys = added.map(({ key }) => key).join(", ");
  const first = added.at(0);
  const text = [
    isOne
      ? first
        ? `Added as ${first.key}: ${short(first.state.title, MOST_SAID)}.`
        : "Added the issue."
      : `Added ${ids.length} issues${keys ? `: ${keys}` : ""}.`,
    ...(waiting > 0
      ? [
          `${waiting === 1 ? "The number" : "Some numbers"} will still come: Issueyard gives them a moment later.`,
        ]
      : []),
    ...(added.some(({ project }) => publishes(project))
      ? [
          isOne
            ? "It isn't on GitHub: a member can publish it in Issueyard."
            : "They aren't on GitHub: a member can publish them in Issueyard.",
        ]
      : []),
  ].join(" ");
  return { text, isWhole: waiting === 0 };
}

/** Whether issues that were added have their numbers by now. */
export async function numbersCame(
  what: unknown,
  given: BotContext,
): Promise<Reached> {
  const ctx = afresh(given);
  needs(ctx, PROJECT, ISSUE);
  const yard = await yardOf(ctx);
  const ids = strings((what as { ids?: unknown }).ids);
  const issues = await Promise.all(ids.map((id) => issueById(ctx, yard, id)));
  const { text, isWhole } = addedSaid(
    ids,
    issues.filter((issue) => issue !== undefined),
  );
  const { made } = what as { made?: string };
  return {
    state: isWhole ? "WELL" : "WAITING",
    text: made ? `${made} ${text}` : text,
  };
}

export async function addOne(
  ctx: WriteContext,
  yard: Yard,
  issue: NewIssue,
  index: number,
  at: string,
  keys: ReadonlyMap<NewIssue, string>,
  createdBy: { address?: string; label: string },
  /** Runs with its id before anything of it is written. */
  before?: (id: string) => Promise<void>,
): Promise<string> {
  const { project, parent } = issue;
  const name = `issue ${index}`;
  const document = await newDocument(
    ctx,
    yard,
    AN_ISSUE,
    name,
    issue.title,
    at,
  );
  const { id } = document.header;
  if (!(await lyingHere(ctx, [id])).has(id)) await lay(ctx, document);
  // Carried out before, up to here or all of it.
  else if (await issueById(ctx, yard, id)) return id;
  await before?.(id);
  await send(ctx, id, name, [
    IssueModel.actions.initIssue({
      projectId: project.id,
      title: issue.title,
      description: issue.description,
      revisionId: idFrom(ctx.changeId, `${name}/revision`),
      statusId: issue.status.id,
      sortKey: keys.get(issue)!,
      priority: issue.priority,
      source: "NATIVE",
      assignees: issue.assignees.map((address) => ({ address })),
      labelIds: issue.labels.map((label) => label.id),
      startDate: issue.startDate,
      dueDate: issue.dueDate,
      parentId: parent?.id ?? null,
      // A sub-issue starts in its parent's, as in the app.
      cycleId:
        issue.cycleId === undefined
          ? (parent?.state.cycleId ?? null)
          : issue.cycleId,
      initiativeId: parent?.state.initiativeId ?? null,
      createdBy,
      at: new Date().toISOString(),
    }),
  ]);
  return id;
}

// ---- The changes ----

export const NEW_ISSUE = {
  title: text("One line that says what it is about"),
  description: text(
    "Markdown: what was said, with steps, links and names, and nothing made up",
  ),
  status: text("Only if said; else the project's usual first one"),
  priority: {
    type: "string",
    enum: PRIORITIES,
    description: "Only if said",
  },
  assignees: list("Names of members, only if said who does it"),
  labels: list("Labels the project has, if one clearly fits"),
  start_date: text("YYYY-MM-DD, only if said"),
  due_date: text("YYYY-MM-DD, only if said"),
  cycle: text("A cycle by name, or active; only if said"),
  parent: text("The key of the issue that this is a part of"),
};
export const WHICH_PROJECT = text(
  "Key or name of the project; ask if it isn't clear",
);
export const WHICH_ISSUE = text("Its key, such as API-12");

const addIssue: Kind = {
  name: "issueyard_add_issue",
  label: "Add an issue",
  about: "A new issue in a project, with its status, people, labels and dates.",
  description:
    "Adds one issue. First search whether it is there already, and look at issueyard_project for its labels and statuses. Only the title and the project are needed: don't ask for the rest, but give all that was said.",
  parameters: parameters({ project: WHICH_PROJECT, ...NEW_ISSUE }, ["title"]),
  careful: false,
  least: "MEMBER",
  follow: numbersCame,
  work: async (args, ctx, yard) => {
    const issue = await newIssueFrom(args, ctx, yard);
    const name = await namesFor(ctx, yard);
    const { project, title } = issue;
    return {
      title: cardTitle("Add ", title, ` to ${project.key}`),
      lines: [
        { label: "Project", after: `${project.key} ${project.name}` },
        { label: "Title", after: title },
        ...pieces("Description", issue.description),
        ...fieldsOf(issue, name).map(([label, after]) => ({ label, after })),
        ...(publishes(project)
          ? [{ label: "GitHub", after: NOT_PUBLISHED }]
          : []),
      ],
      on: null,
      from: basisOf(issue),
      carryOut: (change, at) => addAll(change, yard, [issue], at),
    };
  },
};

const addIssues: Kind = {
  name: "issueyard_add_issues",
  label: "Add several issues",
  about: `Up to ${MOST_ISSUES} new issues at once, such as from a list somebody pasted.`,
  description: `Adds up to ${MOST_ISSUES} issues at once, on one card. For a list, use this and not one call for each. Each issue takes the same as in issueyard_add_issue; search first for those that may be there already.`,
  parameters: parameters(
    {
      project: WHICH_PROJECT,
      issues: {
        type: "array",
        description: "In the order of the list",
        items: parameters(NEW_ISSUE, ["title"]),
      },
    },
    ["issues"],
  ),
  careful: false,
  least: "MEMBER",
  follow: numbersCame,
  work: async (args, ctx, yard) => {
    const given = (args.issues ?? []) as Values[];
    if (given.length === 0 || given.length > MOST_ISSUES)
      throw new Refusal(
        `Between 1 and ${MOST_ISSUES} issues can be added at once.`,
      );
    const issues: NewIssue[] = [];
    for (const one of given)
      issues.push(
        await newIssueFrom({ ...one, project: args.project }, ctx, yard),
      );
    const name = await namesFor(ctx, yard);
    const [{ project }] = issues;
    return {
      title:
        `Add ${issues.length} issues to ${project.key} ${project.name}`.slice(
          0,
          MOST_TITLE,
        ),
      lines: [
        { label: "Project", after: `${project.key} ${project.name}` },
        ...linesOf(issues, name),
        ...(publishes(project)
          ? [{ label: "GitHub", after: NOT_PUBLISHED }]
          : []),
      ],
      on: null,
      from: issues.map(basisOf),
      carryOut: (change, at) => addAll(change, yard, issues, at),
    };
  },
};

const NOTHING_TO_DO = (key: string) =>
  new Refusal(`${key} is like that already, so there is nothing to change.`);

const isClosed = (status?: StatusRecord) =>
  status?.category === "COMPLETED" || status?.category === "CANCELED";

export const isGone = (value: unknown) =>
  /^(none|no|remove)$/i.test(str(value));

const updateIssue: Kind = {
  name: "issueyard_update_issue",
  label: "Change an issue",
  about:
    "Its status, also to close it, and its title, priority, people, labels, dates, cycle, initiative and parent.",
  description:
    "Changes fields of an issue. Read it first with issueyard_issue. To close it, set a completed status if the work is done and a canceled one if it won't be done; ask if that isn't clear. Give only the fields that change.",
  parameters: parameters(
    {
      issue: WHICH_ISSUE,
      status: text("A status of its project, or completed, canceled"),
      title: text(),
      priority: { type: "string", enum: PRIORITIES },
      add_assignees: list("Names of members"),
      remove_assignees: list("Names of members"),
      add_labels: list("Labels of the project"),
      remove_labels: list("Labels of the project"),
      start_date: text("YYYY-MM-DD, or none"),
      due_date: text("YYYY-MM-DD, or none"),
      cycle: text("A cycle by name, or active, or none"),
      initiative: text("Its title, or none"),
      parent: text("The key of the issue that it is a part of, or none"),
    },
    ["issue"],
  ),
  careful: false,
  least: "MEMBER",
  work: async (args, ctx, yard) => {
    const issue = await changeable(ctx, yard, args.issue);
    const { state, project, key } = issue;
    const name = await namesFor(ctx, yard);
    const lines: CardLine[] = [];
    const fields: string[] = [];
    const makers: ((at: string, sortKey: string) => Action)[] = [];
    const differs = (
      field: string,
      label: string,
      before: string,
      after: string,
    ) => {
      fields.push(field);
      lines.push({ label, before: before || "none", after: after || "none" });
    };
    const { actions } = IssueModel;

    const title = str(args.title) ? titleIn(args.title) : state.title;
    if (title !== state.title) {
      differs("title", "Title", state.title, title);
      makers.push((at) => actions.setTitle({ title, at }));
    }
    const status = str(args.status)
      ? statusIn(project, str(args.status))
      : undefined;
    const isMoved = status !== undefined && status.id !== state.statusId;
    if (isMoved) {
      differs("status", "Status", statusOf(issue)?.name ?? "", status.name);
      makers.push((at, sortKey) =>
        actions.setStatus({ statusId: status.id, sortKey, at }),
      );
    }
    const priority = str(args.priority)
      ? priorityIn(args.priority)
      : state.priority;
    if (priority !== state.priority) {
      differs(
        "priority",
        "Priority",
        state.priority.toLowerCase(),
        priority.toLowerCase(),
      );
      makers.push((at) => actions.setPriority({ priority, at }));
    }

    const had = state.assignees.flatMap(({ address }) =>
      address ? [address] : [],
    );
    const plus = await membersIn(ctx, yard, strings(args.add_assignees));
    const minus = await membersIn(ctx, yard, strings(args.remove_assignees));
    const added = plus
      .map(({ address }) => address)
      .filter((address) => !had.includes(address));
    const removed = minus
      .map(({ address }) => address)
      .filter((address) => had.includes(address));
    if (added.length + removed.length > 0) {
      const has = [
        ...had.filter((address) => !removed.includes(address)),
        ...added,
      ];
      const others = state.assignees.length - had.length;
      if (has.length + others > ASSIGNEE_MAX)
        throw new Refusal(`An issue can have up to ${ASSIGNEE_MAX} assignees.`);
      differs(
        "assignees",
        "Assigned to",
        had.map(name).join(", "),
        has.map(name).join(", "),
      );
      for (const address of removed)
        makers.push((at) => actions.removeAssignee({ address, at }));
      for (const address of added)
        makers.push((at) => actions.addAssignee({ address, at }));
    }

    const plusLabels = labelsIn(project, strings(args.add_labels)).filter(
      ({ id }) => !state.labelIds.includes(id),
    );
    const minusLabels = labelsIn(project, strings(args.remove_labels)).filter(
      ({ id }) => state.labelIds.includes(id),
    );
    if (plusLabels.length + minusLabels.length > 0) {
      const now = project.labels.filter(({ id }) =>
        state.labelIds.includes(id),
      );
      differs(
        "labels",
        "Labels",
        now.map((one) => one.name).join(", "),
        [...now.filter((one) => !minusLabels.includes(one)), ...plusLabels]
          .map((one) => one.name)
          .join(", "),
      );
      for (const { id: labelId } of minusLabels)
        makers.push((at) => actions.removeLabel({ labelId, at }));
      for (const { id: labelId } of plusLabels)
        makers.push((at) => actions.addLabel({ labelId, at }));
    }

    const dateFrom = (value: unknown, what: string, now?: string | null) =>
      isGone(value) ? null : (dayIn(value, what) ?? now ?? null);
    const startDate = dateFrom(args.start_date, "start_date", state.startDate);
    const dueDate = dateFrom(args.due_date, "due_date", state.dueDate);
    if (!datesInOrder(startDate, dueDate))
      throw new Refusal("An issue can't be due before it starts.");
    const starts = startDate !== (state.startDate ?? null);
    const ends = dueDate !== (state.dueDate ?? null);
    if (starts)
      differs("dates", "Start", state.startDate ?? "", startDate ?? "");
    if (ends) differs("dates", "Due", state.dueDate ?? "", dueDate ?? "");
    if (starts || ends)
      makers.push((at) => actions.setDates({ startDate, dueDate, at }));

    let initiative: string | null = null;
    const cycleId = isGone(args.cycle)
      ? null
      : str(args.cycle)
        ? cycleIn(project, str(args.cycle)).id
        : (state.cycleId ?? null);
    if (cycleId !== (state.cycleId ?? null)) {
      differs(
        "cycle",
        "Cycle",
        cycleName(project, state.cycleId),
        cycleName(project, cycleId),
      );
      makers.push((at) => actions.setCycle({ cycleId, at }));
    }

    if (str(args.initiative)) {
      needs(ctx, INITIATIVE);
      if (!project.features.initiatives && !isGone(args.initiative))
        throw new Refusal(`${project.key} has initiatives turned off.`);
      const wanted = isGone(args.initiative)
        ? undefined
        : await savedIn(ctx, yard, INITIATIVE, str(args.initiative));
      const initiativeId = wanted?.id ?? null;
      if (initiativeId !== (state.initiativeId ?? null)) {
        const now = (await savedOf(ctx, yard, INITIATIVE)).find(
          ({ id }) => id === state.initiativeId,
        );
        differs(
          "initiative",
          "Initiative",
          now?.name ?? "",
          wanted?.name ?? "",
        );
        makers.push((at) => actions.setInitiative({ initiativeId, at }));
      }
      initiative = initiativeId;
    }

    const parent =
      str(args.parent) && !isGone(args.parent)
        ? await issueIn(ctx, yard, str(args.parent))
        : null;
    const parentId = str(args.parent)
      ? (parent?.id ?? null)
      : (state.parentId ?? null);
    if (parentId !== (state.parentId ?? null)) {
      if (parent) await mayLieUnder(ctx, yard, parent, project, issue);
      const old = state.parentId
        ? await issueById(ctx, yard, state.parentId)
        : undefined;
      const said = (one: Issue | null | undefined) =>
        one ? `${one.key} ${one.state.title}` : "";
      differs("parent", "Sub-issue of", said(old), said(parent));
      makers.push((at) => actions.setParent({ parentId, at }));
    }

    if (makers.length === 0) throw NOTHING_TO_DO(key);
    notOnGitHub(
      issue,
      [...new Set(fields)],
      isMoved ? status : statusOf(issue),
    );
    // The project's own setting; the Switchboard does it a moment later.
    const closesOthers =
      isMoved &&
      isClosed(status) &&
      !isClosed(statusOf(issue)) &&
      project.automation.closeChildrenWhenParentCloses &&
      (await levelsBelow(ctx, yard, issue)) > 1;
    const stayOpen =
      isMoved &&
      status.category === "COMPLETED" &&
      !project.automation.closeChildrenWhenParentCloses
        ? await openBelow(ctx, yard, issue)
        : 0;
    return {
      title: cardTitle(`Change ${key} `, state.title),
      lines: [
        { label: "Issue", after: `${key} ${state.title}` },
        ...lines,
        ...(closesOthers
          ? [{ label: "Then", after: "Its open sub-issues are closed too" }]
          : []),
        ...(stayOpen > 0
          ? [
              {
                label: "Still open",
                after: `${stayOpen} ${stayOpen === 1 ? "sub-issue" : "sub-issues"}`,
              },
            ]
          : []),
      ],
      on: issue,
      from: [
        status?.id,
        added,
        removed,
        plusLabels,
        minusLabels,
        cycleId,
        initiative,
        parentId,
      ],
      carryOut: async (change) => {
        const at = new Date().toISOString();
        const sortKey = isMoved
          ? await topKey(change, yard, project, status.id)
          : "";
        await send(
          change,
          issue.id,
          "change",
          makers.map((make) => make(at, sortKey)),
        );
        return {
          text: `Changed ${key}: ${lines.map(({ label, after }) => `${label} ${short(after, MOST_SAID)}`).join(", ")}.`,
          documents: [{ id: issue.id, title: `${key} ${title}` }],
        };
      },
    };
  },
};

const rewriteDescription: Kind = {
  name: "issueyard_rewrite_description",
  label: "Rewrite a description",
  about:
    "Puts a new text in place of the description of an issue or an initiative, which is gone then.",
  description:
    "Replaces the whole description of an issue or of an initiative. Read it first with issueyard_issue or issueyard_saved and keep what still holds. To add something to an issue, comment.",
  parameters: parameters(
    {
      issue: WHICH_ISSUE,
      initiative: text("Its title, in place of issue"),
      description: text("The whole new text, Markdown"),
    },
    ["description"],
  ),
  careful: true,
  least: "MEMBER",
  work: async (args, ctx, yard) => {
    const description = str(args.description);
    if (str(args.issue) && str(args.initiative))
      throw new Refusal("Name an issue or an initiative, not both.");
    if (str(args.initiative)) {
      needs(ctx, INITIATIVE);
      const { id, name, state } = await savedIn(
        ctx,
        yard,
        INITIATIVE,
        str(args.initiative),
      );
      return rewritten(
        { id, name, what: "Initiative", state },
        description,
        (revisionId) =>
          InitiativeModel.actions.setInitiativeDescription({
            description,
            expectedRevisionId: state.descriptionRevisionId,
            revisionId,
            at: new Date().toISOString(),
          }),
      );
    }
    const issue = await changeable(ctx, yard, args.issue);
    const { id, key, state } = issue;
    const worked = rewritten(
      { id, name: `${key} ${state.title}`, what: "Issue", state },
      description,
      (revisionId) =>
        IssueModel.actions.setDescription({
          description,
          expectedRevisionId: state.descriptionRevisionId,
          revisionId,
          at: new Date().toISOString(),
        }),
    );
    notOnGitHub(issue, ["description"]);
    return worked;
  },
};

function rewritten(
  {
    id,
    name,
    what,
    state,
  }: {
    id: string;
    name: string;
    what: string;
    state: { description: string; descriptionRevisionId: string };
  },
  description: string,
  action: (revisionId: string) => Action,
): Worked {
  const { description: was } = state;
  if (description === was) throw NOTHING_TO_DO(name);
  const isShort =
    was.length <= MOST_IN_A_LINE && description.length <= MOST_IN_A_LINE;
  return {
    title: cardTitle("Rewrite the description of ", name),
    lines: [
      { label: what, after: name },
      ...(isShort
        ? [
            {
              label: "Description",
              before: was || "none",
              after: description || "none",
            },
          ]
        : [
            {
              label: "Goes away",
              after: `The description of ${was.length.toLocaleString("en")} letters that is there now`,
            },
            ...pieces("New description", description || "none"),
          ]),
    ],
    on: { id },
    from: state.descriptionRevisionId,
    carryOut: async (change) => {
      await send(change, id, "change", [
        action(idFrom(change.changeId, "revision")),
      ]);
      return {
        text: `Rewrote the description of ${name}.`,
        documents: [{ id, title: name }],
      };
    },
  };
}

const addComment: Kind = {
  name: "issueyard_comment",
  label: "Comment on an issue",
  about: "A comment that says who asked for it and that a bot wrote it.",
  description:
    "Adds a comment to an issue. Who asked for it is put under it by itself. A name in the text alone tells nobody: give those who shall read it in mention.",
  parameters: parameters(
    {
      issue: WHICH_ISSUE,
      comment: text("Markdown, in the words of who asked"),
      mention: list("Names of members who shall be told of it"),
    },
    ["issue", "comment"],
  ),
  careful: false,
  least: "GUEST",
  work: async (args, ctx, yard) => {
    const issue = await issueIn(ctx, yard, str(args.issue));
    notArchived(issue.project);
    const comment = str(args.comment);
    if (!comment) throw new Refusal("Say what the comment is.");
    if (comment.length > MOST_COMMENT)
      throw new Refusal("That is too long for a comment.");
    const { key, state } = issue;
    const told = await membersIn(ctx, yard, strings(args.mention));
    if (told.length > MOST_MENTIONED)
      throw new Refusal(
        `A comment can mention up to ${MOST_MENTIONED} members here.`,
      );
    const name = await namesFor(ctx, yard);
    // As the app's own editor writes them.
    const mentions = told.map(
      ({ address }) =>
        `[@${plainName(name(address)).replace(/[()]/g, "")}](mention:${address})`,
    );
    // What the Switchboard signs doesn't reach GitHub, so it doesn't look so.
    const internal = state.github?.tracking === "TRACKED";
    return {
      title: cardTitle(`Comment on ${key} `, state.title),
      lines: [
        { label: "Issue", after: `${key} ${state.title}` },
        ...pieces("Comment", comment),
        ...(told.length > 0
          ? [
              {
                label: "Mentions",
                after: told.map(({ address }) => name(address)).join(", "),
              },
            ]
          : []),
        { label: "Under it", after: "Who asked, and the name of the bot" },
        ...(internal ? [{ label: "GitHub", after: "Stays in Issueyard" }] : []),
      ],
      on: issue,
      from: [internal, told.map(({ address }) => address)],
      carryOut: async (change) => {
        const asker = plainName(change.by.asker);
        const signed = [
          ...(mentions.length > 0 ? [mentions.join(" ")] : []),
          comment,
          `— ${asker}, ${throughBot(change)}`,
        ].join("\n\n");
        await send(change, issue.id, "change", [
          IssueModel.actions.addComment({
            id: idFrom(change.changeId, "comment"),
            body: signed,
            parentId: null,
            internal,
            actorLabel: labelled(`${asker}, ${throughBot(change)}`),
            at: new Date().toISOString(),
          }),
        ]);
        return {
          text: `Commented on ${key}.${internal ? " It stays in Issueyard and isn't on GitHub." : ""}`,
          documents: [named(issue)],
        };
      },
    };
  },
};

const RELATIONS = {
  blocks: { kind: "BLOCKS", label: "Blocks", isTurned: false },
  blocked_by: { kind: "BLOCKS", label: "Blocked by", isTurned: true },
  relates: { kind: "RELATES", label: "Related to", isTurned: false },
  duplicate_of: { kind: "DUPLICATES", label: "Duplicate of", isTurned: false },
} as const;

/** Where the app puts an issue that it closes as a duplicate. */
const duplicateStatus = (project: Project) =>
  (
    project.statuses.find(
      ({ category, closeReason }) =>
        category === "CANCELED" && closeReason === "DUPLICATE",
    ) ?? statusIn(project, "canceled")
  ).name;

const relateIssues: Kind = {
  name: "issueyard_relate_issues",
  label: "Relate two issues",
  about: "One blocks the other, is a duplicate of it or has to do with it.",
  description:
    "Relates an issue to another one. It closes neither: a duplicate that shall be closed needs issueyard_update_issue as well. Taking a relation away is done in Issueyard.",
  parameters: parameters(
    {
      issue: WHICH_ISSUE,
      how: { type: "string", enum: Object.keys(RELATIONS) },
      other: text("The key of the other issue"),
    },
    ["issue", "how", "other"],
  ),
  careful: false,
  least: "MEMBER",
  work: async (args, ctx, yard) => {
    const issue = await changeable(ctx, yard, args.issue);
    const other = await changeable(ctx, yard, args.other);
    if (issue.id === other.id)
      throw new Refusal("An issue can't be related to itself.");
    const how = str(args.how);
    if (!Object.hasOwn(RELATIONS, how))
      throw new Refusal(
        `Two issues are related by one of: ${Object.keys(RELATIONS).join(", ")}.`,
      );
    const { kind, label, isTurned } = RELATIONS[how as keyof typeof RELATIONS];
    // Being blocked is kept with the issue that blocks.
    const [on, target] = isTurned ? [other, issue] : [issue, other];
    const isThere = (one: Issue, to: Issue) =>
      one.state.relations.some(
        (relation) =>
          relation.kind === kind && relation.targetIssueId === to.id,
      );
    if (isThere(on, target) || (kind === "RELATES" && isThere(target, on)))
      throw NOTHING_TO_DO(issue.key);
    return {
      title: `Relate ${issue.key} to ${other.key}`,
      lines: [
        { label: "Issue", after: `${issue.key} ${issue.state.title}` },
        { label, after: `${other.key} ${other.state.title}` },
      ],
      on,
      from: [on.id, target.id],
      carryOut: async (change) => {
        await send(change, on.id, "change", [
          IssueModel.actions.addRelation({
            id: idFrom(change.changeId, "relation"),
            kind,
            targetIssueId: target.id,
            at: new Date().toISOString(),
          }),
        ]);
        const said =
          `Done: ${issue.key} is now ${label.toLowerCase()} ${other.key}.`.replace(
            "is now blocks",
            "now blocks",
          );
        return {
          text:
            how === "duplicate_of" && !isClosed(statusOf(issue))
              ? `${said} ${issue.key} is still open: closing it as a duplicate is a change of its own, to the status ${duplicateStatus(issue.project)}.`
              : said,
          documents: [named(issue), named(other)],
        };
      },
    };
  },
};

export const ISSUE_KINDS: Kind[] = [
  addIssue,
  addIssues,
  updateIssue,
  rewriteDescription,
  addComment,
  relateIssues,
];

// ---- Planning and carrying out ----

const typesOf = ({ types = [PROJECT, ISSUE] }: Kind) => types;

async function workedOut(kind: Kind, args: Values, ctx: Working) {
  needs(ctx, ...typesOf(kind));
  const yard = await yardOf(ctx);
  await mayChange(ctx, yard, kind);
  const worked = await kind.work(args, ctx, yard);
  const { title, lines, on, from } = worked;
  return { worked, basis: hash([title, lines, on?.id ?? null, from]) };
}

async function planned(kind: Kind, asked: Values, given: BotContext) {
  const ctx = afresh(given);
  const args = givenFor(kind.parameters, asked);
  const { worked, basis } = await workedOut(kind, args, ctx);
  const { title, lines, on, chosen } = worked;
  const todo: Todo = {
    args: { ...args, ...chosen },
    basis,
    at: new Date(ctx.now).toISOString(),
    on: on?.id ?? null,
  };
  if (
    lines.length > MOST_LINES ||
    lines.some(
      ({ before = "", after }) =>
        Math.max(before.length, after.length) > MOST_IN_A_LINE,
    ) ||
    JSON.stringify(todo).length > MOST_TODO
  )
    throw new Refusal("That is too much for one card. Do it in parts.");
  return {
    title,
    lines,
    touches: [
      on?.id ?? ctx.driveId,
      ...(worked.with ?? []).map(({ id }) => id),
    ],
    basis,
    todo,
  } satisfies Plan;
}

type Sent = {
  action: { id: string };
  error: string | null;
  deniedReason: string | null;
};
const wasTaken = ({ error, deniedReason }: Sent) => !error && !deniedReason;

/** Whether actions that `send` sent under this name are on a document already. */
export async function wasSent(
  ctx: WriteContext,
  on: string,
  name: string,
  /** When the change was planned. */
  since: string,
): Promise<boolean> {
  const own = new Set(actionIds(ctx.changeId, name, MOST_ACTIONS));
  const operations = (await operationsOf<Sent>(ctx, on, since)).filter(
    ({ action }) => own.has(action.id),
  );
  const taken = operations.filter(wasTaken).length;
  if (taken > 0 && taken < operations.length) throw onlyAPart();
  return taken > 0;
}

/** Whether this very change is on its document already. */
export const wasDone = async (
  ctx: WriteContext,
  { on, at }: Pick<Todo, "on" | "at">,
) => on !== null && wasSent(ctx, on, "change", at);

async function carriedOut(
  kind: Kind,
  todo: Todo,
  given: ChangeContext,
): Promise<Done> {
  const ctx = { ...afresh(given), writer: throughChat(given) };
  needs(ctx, ...typesOf(kind));
  const yard = await yardOf(ctx);
  const { address, label } = await creatorOf(ctx, yard);
  ctx.writer = throughChat(given, { address, through: label });
  await mayChange(ctx, yard, kind);
  await wasAllowed(ctx, yard, kind.least);
  if (await wasDone(ctx, todo)) {
    if (kind.again) return kind.again(todo.args, ctx, yard);
    const issue = await issueById(ctx, yard, todo.on!);
    return {
      text: "That was done already.",
      documents: issue ? [named(issue)] : [],
    };
  }
  const { worked, basis } = await workedOut(kind, todo.args, ctx);
  if (basis !== todo.basis)
    throw new Refusal(
      "This was changed in Issueyard since it was shown, so nothing was done. Ask again.",
    );
  return worked.carryOut(ctx, todo.at);
}

/** What the chat may do with a kind of change. */
export function changeOf(kind: Kind): BotChange {
  const { name, label, about, description, parameters: takes, careful } = kind;
  const { follow, least } = kind;
  return {
    name,
    label,
    about,
    description,
    parameters: takes,
    careful,
    plan: (args, ctx) => planned(kind, args, ctx),
    run: (todo, ctx) => carriedOut(kind, todo as Todo, ctx),
    ...(follow ? { follow } : {}),
    // Whoever may write in the drive needn't be an admin: the card says so then.
    ...(least === "ADMIN"
      ? {
          may: async (who: string, _: unknown, ctx: BotContext) =>
            holds(await yardOf(ctx), who.toLowerCase(), least),
        }
      : {}),
  };
}
