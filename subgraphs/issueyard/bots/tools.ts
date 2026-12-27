/**
 * What a bot can look up in Issueyard. Lists come from the issue index, as in
 * the app, and single things from their documents. Each tool names the real id
 * of what it tells of, so that the chat can link it, and answers in words when
 * it can't answer.
 */
import { FROM_OUTSIDE } from "../../../document-models/shared/webhook-label.js";
import { cycleLines } from "../../../processors/agent-gateway/index.js";
import {
  planRef,
  resolveStatus,
  type PlanState,
} from "../../../processors/agent-gateway/index.js";
import { latestWorking } from "../../../packages/agent-sessions/src/index.js";
import {
  Refusal,
  type Answer,
  type BotContext,
  type BotTool,
  type Values,
} from "./agreement.js";
import { eventsOf } from "./history.js";
import {
  CALLED,
  filtersSaid,
  savedIn,
  savedLine,
  savedOf,
  widgetSaid,
  type Condition,
  type Saved,
  type SavedType,
} from "./saved.js";
import {
  actorsFor,
  askIndex,
  DASHBOARD,
  documentOf,
  INITIATIVE,
  ISSUE,
  issueById,
  issueIn,
  lyingHere,
  memberIn,
  namesFor,
  needs,
  isOpen,
  PLAN,
  PROJECT,
  projectIn,
  resolved,
  statusOf,
  SORTS_ISSUES,
  VIEW,
  WORKSPACE,
  yardOf,
  type Issue,
  type Project,
  type Yard,
} from "./yard.js";

/** Trimmed, and without what a database doesn't take: halves of signs and zeros. */
export const str = (value: unknown) =>
  typeof value === "string"
    ? value.toWellFormed().replaceAll("\0", "").trim()
    : "";
export const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).map(str).filter(Boolean);

export const PRIORITIES = ["urgent", "high", "medium", "low", "none"];
const CLOSED = ["COMPLETED", "CANCELED"];

const day = (iso: string | null | undefined) => (iso ?? "").slice(0, 10);
const some = (label: string, value: string | null | undefined) =>
  value ? [`${label}: ${value}`] : [];

/** Cut where it gets too long, and says so. */
export function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  const kept = text.slice(0, most).replace(/[\uD800-\uDBFF]$/, "");
  return `${kept}… [cut: ${text.length - kept.length} more letters]`;
}

/** A calendar day, or why it isn't one. */
export function dayIn(value: unknown, what: string): string | null {
  const text = str(value);
  if (!text) return null;
  const isDay =
    /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) &&
    new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);
  if (!isDay)
    throw new Refusal(`“${what}” has to be a day such as 2026-03-31.`);
  return text;
}

export const labelsIn = (project: Project, names: readonly string[]) =>
  names.map((name) => {
    const label = project.labels.find(
      (one) => one.name.toLowerCase() === name.toLowerCase(),
    );
    if (!label)
      throw new Refusal(
        `There is no label “${cut(name, 80)}” in ${project.key}. Its labels are: ${project.labels.map((one) => one.name).join(", ") || "none"}.`,
      );
    return label;
  });

/** One that the app's picker offers: active or still to come. */
export function cycleIn(project: Project, ref: string) {
  const cycles = project.features.cycles ? cycleLines(project) : [];
  const lower = ref.toLowerCase();
  const found = cycles.filter(({ name }) => name.toLowerCase() === lower);
  const meant =
    found.length === 0 && /^(active|current)$/.test(lower)
      ? cycles.filter(({ state }) => state === "active")
      : found;
  if (meant.length !== 1)
    throw new Refusal(
      `${meant.length === 0 ? "There is no" : "There is more than one"} cycle “${cut(ref, 80)}” in ${project.key} that is active or still to come. There are: ${cycles.map(({ name, state }) => `${name} (${state})`).join(", ") || "none"}.`,
    );
  return meant[0];
}

export function statusIn(project: Project, ref: string) {
  const status = resolveStatus(project, ref);
  if ("code" in status)
    throw new Refusal(
      `There is no status “${cut(ref, 80)}” in ${project.key}. There are: ${project.statuses.map(({ name }) => name).join(", ")}.`,
    );
  return status;
}

// ---- Rows of the index ----

type Row = {
  id: string;
  projectId: string;
  key: string | null;
  title: string;
  statusId: string;
  statusCategory: string;
  priority: string;
  assignees: { address: string | null; githubLogin: string | null }[];
  labelIds: string[];
  startDate: string | null;
  dueDate: string | null;
  parentId: string | null;
  blocked: boolean;
  createdBy: string | null;
  createdByKind: string;
  updatedAt: string;
  archivedAt: string | null;
};

const ROW = `id projectId key title statusId statusCategory priority
  assignees { address githubLogin } labelIds startDate dueDate parentId
  blocked createdBy createdByKind updatedAt archivedAt`;

const keyOf = (row: Pick<Row, "id" | "key">, project: Project) =>
  row.key ?? `${project.key}-·${row.id.slice(0, 4)}`;

/** Rows of open projects whose documents lie in this drive. */
async function openRows<T extends Pick<Row, "id" | "projectId">>(
  ctx: BotContext,
  yard: Yard,
  rows: readonly T[],
): Promise<(T & { project: Project })[]> {
  const mine = rows.flatMap((row) => {
    const project = yard.projects.find(({ id }) => id === row.projectId);
    return project ? [{ ...row, project }] : [];
  });
  const here = await lyingHere(
    ctx,
    mine.map(({ id }) => id),
  );
  return mine.filter(({ id }) => here.has(id));
}

async function linesFor(ctx: BotContext, yard: Yard) {
  const name = await namesFor(ctx, yard);
  return (row: Row & { project: Project }) => {
    const { project } = row;
    const status = project.statuses.find(({ id }) => id === row.statusId);
    const labels = project.labels.filter(({ id }) => row.labelIds.includes(id));
    return [
      `${keyOf(row, project)} ${row.title} (${row.id})`,
      status?.name ?? row.statusCategory.toLowerCase(),
      ...(row.priority === "NONE" ? [] : [row.priority.toLowerCase()]),
      row.assignees
        .map(({ address, githubLogin }) =>
          address ? name(address) : `@${githubLogin}`,
        )
        .join(", ") || "nobody assigned",
      ...some("labels", labels.map((label) => label.name).join(", ")),
      ...some("start", row.startDate),
      ...some("due", row.dueDate),
      ...(row.blocked ? ["blocked"] : []),
      ...(row.archivedAt ? ["archived"] : []),
      // Only what a webhook added is the Switchboard's and nobody's.
      ...(row.createdByKind === "BOT" && !row.createdBy ? [FROM_OUTSIDE] : []),
      `changed ${day(row.updatedAt)}`,
    ].join(" | ");
  };
}

const documentsOf = (rows: readonly (Row & { project: Project })[]) =>
  rows.map((row) => ({
    id: row.id,
    title: `${keyOf(row, row.project)} ${row.title}`,
  }));

async function listed(
  ctx: BotContext,
  yard: Yard,
  given: {
    projects: readonly Project[];
    conditions: Condition[];
    text?: string;
    archived?: boolean;
    order: { field: string; direction: "ASC" | "DESC" };
    first: number;
    after?: string | null;
  },
) {
  const conditions = [
    {
      field: "project",
      op: "is",
      values: given.projects.map(({ id }) => id),
    },
    ...given.conditions,
  ].map((condition, at) => ({ id: `c${at}`, ...condition }));
  const { listIssues, issueGroups } = (await askIndex(
    ctx,
    `query IssueyardList($query: IssueQuery!, $first: Int!, $after: String) {
      listIssues(query: $query, first: $first, after: $after) {
        rows { ${ROW} } endCursor hasMore
      }
      issueGroups(query: $query, firstPerGroup: 0) { count }
    }`,
    {
      first: given.first,
      after: given.after ?? null,
      query: {
        workspaceId: yard.workspace.id,
        filters: [{ version: 1, match: "all", conditions }],
        search: given.text || null,
        includeArchived: given.archived ?? false,
        ordering: given.order,
        today: day(new Date(ctx.now).toISOString()),
        timeZone: "UTC",
      },
    },
  )) as {
    listIssues: { rows: Row[]; endCursor: string | null; hasMore: boolean };
    issueGroups: { count: number }[];
  };
  return {
    rows: await openRows(ctx, yard, listIssues.rows),
    all: issueGroups.reduce((sum, { count }) => sum + count, 0),
    next: listIssues.hasMore ? listIssues.endCursor : null,
  };
}

/** The named project, or all that aren't archived. */
const projectsIn = (yard: Yard, ref: unknown): Project[] =>
  str(ref)
    ? [projectIn(yard, str(ref))]
    : yard.projects.filter(({ archivedAt }) => !archivedAt);

// ---- The workspace and its projects ----

const openCount = async (ctx: BotContext, yard: Yard, project: Project) => {
  if (!isOpen(ctx, ISSUE)) return [];
  const { all } = await listed(ctx, yard, {
    projects: [project],
    conditions: [{ field: "statusCategory", op: "is_not", values: CLOSED }],
    order: { field: "UPDATED", direction: "DESC" },
    first: 1,
  });
  return [`${all} open issues`];
};

/** Of each kind of what was saved: the answer has room for no more. */
const MOST_SAVED = 60;
const savedLines = <T>(all: readonly T[], line: (one: T) => string) => [
  ...all.slice(0, MOST_SAVED).map((one) => `- ${line(one)}`),
  ...(all.length > MOST_SAVED ? [`- and ${all.length - MOST_SAVED} more`] : []),
];

/** What the bot was let see of these, and nothing said of what it wasn't. */
async function savedIfOpen<T extends SavedType>(
  ctx: BotContext,
  yard: Yard,
  type: T,
) {
  return isOpen(ctx, type) ? savedOf(ctx, yard, type) : [];
}

async function overview(_: Values, ctx: BotContext): Promise<Answer> {
  needs(ctx, PROJECT);
  const yard = await yardOf(ctx);
  const { workspace } = yard;
  const name = await namesFor(ctx, yard);
  const open = projectsIn(yard, undefined);
  const lines = await Promise.all(
    open.map(async (project) =>
      [
        `${project.key} ${project.name} (${project.id})`,
        ...(await openCount(ctx, yard, project)),
        ...some("lead", project.leadAddress && name(project.leadAddress)),
        ...some("about", cut(project.description ?? "", 200)),
      ].join(" | "),
    ),
  );
  const [initiatives, views, dashboards] = await Promise.all([
    savedIfOpen(ctx, yard, INITIATIVE),
    savedIfOpen(ctx, yard, VIEW),
    savedIfOpen(ctx, yard, DASHBOARD),
  ]);
  const others = [
    { title: "Views that everybody sees", all: views },
    { title: "Dashboards", all: dashboards },
  ];
  const people = workspace.members.filter(({ address }) =>
    yard.roles.has(address),
  );
  const archived = yard.projects.length - open.length;
  return {
    text: [
      `Workspace ${workspace.name}.`,
      `Projects: ${open.length}${archived ? `, and ${archived} archived` : ""}`,
      ...lines.map((line) => `- ${line}`),
      ...(initiatives.length > 0
        ? [
            "Initiatives:",
            ...savedLines(initiatives, (one) =>
              [
                savedLine(one),
                one.state.status.toLowerCase(),
                ...some("target", one.state.targetDate),
              ].join(" | "),
            ),
          ]
        : []),
      ...others.flatMap(({ title, all }) =>
        all.length > 0 ? [`${title}:`, ...savedLines(all, savedLine)] : [],
      ),
      ...(isOpen(ctx, WORKSPACE)
        ? [
            `Members: ${people
              .slice(0, 60)
              .map(({ address }) => name(address))
              .join(", ")}${people.length > 60 ? " and more" : ""}`,
          ]
        : []),
    ].join("\n"),
    documents: [
      ...open.map(({ id, key, name: called }) => ({
        id,
        title: `${key} ${called}`,
      })),
      // The chat takes no answer that names a view or a dashboard.
      ...initiatives
        .slice(0, MOST_SAVED)
        .map(({ id, name: title }) => ({ id, title })),
    ],
  };
}

/** An initiative, a view or a dashboard, with what is in it. */
async function savedInFull(args: Values, ctx: BotContext): Promise<Answer> {
  needs(ctx, PROJECT);
  const yard = await yardOf(ctx);
  const kind = str(args.kind);
  const type = Object.hasOwn(SAVED_KINDS, kind) ? SAVED_KINDS[kind] : undefined;
  if (!type) throw new Refusal(`Say which kind: ${KINDS_SAID}.`);
  needs(ctx, type);
  const name = await namesFor(ctx, yard);
  const answer = (one: Saved<SavedType>, lines: string[]): Answer => ({
    text: [`${CALLED[type]} ${savedLine(one)}`, ...lines].join("\n"),
    documents: SORTS_ISSUES.includes(type)
      ? []
      : [{ id: one.id, title: one.name }],
  });
  if (type === INITIATIVE) {
    const one = await savedIn(ctx, yard, INITIATIVE, str(args.name));
    const { state } = one;
    const actor = await actorsFor(ctx, yard);
    const projects = yard.projects.filter(({ id }) =>
      state.projectIds.includes(id),
    );
    return answer(one, [
      `Status: ${state.status.toLowerCase()}`,
      `Priority: ${state.priority.toLowerCase()}`,
      ...some("Owner", state.ownerAddress && name(state.ownerAddress)),
      ...some("Start", state.startDate),
      ...some("Target", state.targetDate),
      `Projects: ${projects.map(({ key }) => key).join(", ") || "none"}`,
      "Description:",
      cut(state.description, 8_000) || "none",
      ...state.updates
        .slice(-5)
        .map(
          ({ author, body, createdAt }) =>
            `- ${day(createdAt)} ${actor(author)}: ${cut(body, 500)}`,
        ),
    ]);
  }
  if (type === VIEW) {
    const one = await savedIn(ctx, yard, VIEW, str(args.name));
    return answer(one, [
      `Shows: ${filtersSaid(one.state.filters, one.project, name)}`,
      `As: ${one.state.layout.toLowerCase()}`,
    ]);
  }
  const one = await savedIn(ctx, yard, DASHBOARD, str(args.name));
  return answer(one, [
    `On it: ${one.state.widgets.length}`,
    ...one.state.widgets.map(
      (widget) => `- ${widgetSaid(widget, one.project, name)}`,
    ),
  ]);
}

/** What a project can have turned on, by the names that a bot is told. */
export const FEATURES = {
  cycles: "cycles",
  initiatives: "initiatives",
  estimates: "estimates",
  sub_issues: "subIssues",
} as const;

const featuresThat = (project: Project, isOn: boolean) =>
  Object.entries(FEATURES)
    .filter(([, feature]) => project.features[feature] === isOn)
    .map(([name]) => name)
    .join(", ");

async function projectInFull(args: Values, ctx: BotContext): Promise<Answer> {
  needs(ctx, PROJECT);
  const yard = await yardOf(ctx);
  const project = projectIn(yard, str(args.project));
  const name = await namesFor(ctx, yard);
  const cycles = project.features.cycles ? cycleLines(project) : [];
  return {
    text: [
      `${project.key} ${project.name} (${project.id})${project.archivedAt ? ", archived" : ""}`,
      ...some("About", cut(project.description ?? "", 2_000)),
      ...some("Lead", project.leadAddress && name(project.leadAddress)),
      ...(await openCount(ctx, yard, project)),
      `Statuses: ${project.statuses.map((one) => `${one.name} (${one.category.toLowerCase()})`).join(", ")}`,
      `Labels: ${project.labels.map((one) => one.name).join(", ") || "none"}`,
      ...some("Turned on", featuresThat(project, true)),
      ...some("Turned off", featuresThat(project, false)),
      ...cycles.map(
        (one) =>
          `Cycle ${one.name}: ${one.startDate} to ${one.endDate}, ${one.state}`,
      ),
      ...some(
        "GitHub",
        project.repositories
          .map((one) => `${one.owner}/${one.name}`)
          .join(", "),
      ),
    ].join("\n"),
    documents: [{ id: project.id, title: `${project.key} ${project.name}` }],
  };
}

// ---- Lists ----

const ORDERS: Record<string, { field: string; direction: "ASC" | "DESC" }> = {
  changed: { field: "UPDATED", direction: "DESC" },
  created: { field: "CREATED", direction: "DESC" },
  due: { field: "DUE_DATE", direction: "ASC" },
  priority: { field: "PRIORITY", direction: "ASC" },
};
const MOST_ROWS = 50;

/** Statuses by name are each project's own. */
function statusCondition(projects: readonly Project[], ref: string): Condition {
  const lower = ref.toLowerCase();
  if (lower === "closed" || lower === "open" || !lower)
    return {
      field: "statusCategory",
      op: lower === "closed" ? "is" : "is_not",
      values: CLOSED,
    };
  const known = projects.flatMap(({ statuses }) => statuses);
  const category = known.find((one) => one.category.toLowerCase() === lower);
  if (category)
    return { field: "statusCategory", op: "is", values: [category.category] };
  const named = known.filter((one) => one.name.toLowerCase() === lower);
  if (named.length === 0)
    throw new Refusal(
      `There is no status “${cut(ref, 80)}”. There are: ${[...new Set(known.map(({ name }) => name))].join(", ")}; or open, closed, all.`,
    );
  // The scope of a list over projects names a status by category and name.
  return {
    field: "status",
    op: "is",
    values: [
      ...new Set(
        named.map((one) => `${one.category}:${one.name.toLowerCase()}`),
      ),
    ],
  };
}

function labelCondition(projects: readonly Project[], ref: string): Condition {
  const lower = ref.toLowerCase();
  const known = projects.flatMap(({ labels }) => labels);
  if (!known.some(({ name }) => name.toLowerCase() === lower))
    throw new Refusal(
      `There is no label “${cut(ref, 80)}”. There are: ${[...new Set(known.map(({ name }) => name))].join(", ") || "none"}.`,
    );
  return { field: "labels", op: "is", values: [`name:${lower}`] };
}

/** What a view or a part of a dashboard keeps in; of one project by its own ids. */
export async function savedFilters(
  args: Values,
  ctx: BotContext,
  yard: Yard,
  project: Project | undefined,
): Promise<Condition[]> {
  const projects = project ? [project] : projectsIn(yard, undefined);
  const conditions: Condition[] = [];
  const status = str(args.status);
  if (status && status.toLowerCase() !== "all") {
    const found = statusCondition(projects, status);
    conditions.push(
      project && found.field === "status"
        ? { ...found, values: [statusIn(project, status).id] }
        : found,
    );
  }
  if (str(args.label))
    conditions.push(
      project
        ? {
            field: "labels",
            op: "is",
            values: labelsIn(project, [str(args.label)]).map(({ id }) => id),
          }
        : labelCondition(projects, str(args.label)),
    );
  conditions.push(
    ...(await assigneeCondition(args.assignee, ctx, yard)),
    ...priorityCondition(args.priority),
    ...(args.blocked === true
      ? [{ field: "blocked", op: "is", values: [true] }]
      : []),
    ...(args.overdue === true
      ? [{ field: "dueDate", op: "before", values: ["today"] }]
      : []),
  );
  return conditions;
}

async function assigneeCondition(
  value: unknown,
  ctx: BotContext,
  yard: Yard,
): Promise<Condition[]> {
  const assignee = str(value);
  if (!assignee) return [];
  const values = /^(nobody|none|unassigned)$/i.test(assignee)
    ? [null]
    : [(await memberIn(ctx, yard, assignee)).address];
  return [{ field: "assignee", op: "is", values }];
}

function priorityCondition(value: unknown): Condition[] {
  const priority = str(value).toLowerCase();
  if (!priority) return [];
  if (!PRIORITIES.includes(priority))
    throw new Refusal(`A priority is one of: ${PRIORITIES.join(", ")}.`);
  return [{ field: "priority", op: "is", values: [priority.toUpperCase()] }];
}

async function issues(args: Values, ctx: BotContext): Promise<Answer> {
  needs(ctx, PROJECT, ISSUE);
  const yard = await yardOf(ctx);
  const projects = projectsIn(yard, args.project);
  if (projects.length === 0)
    return { text: "There are no projects yet.", documents: [] };
  const conditions: Condition[] = [];
  const status = str(args.status);
  if (status.toLowerCase() !== "all")
    conditions.push(statusCondition(projects, status));
  conditions.push(...(await assigneeCondition(args.assignee, ctx, yard)));
  if (str(args.label))
    conditions.push(labelCondition(projects, str(args.label)));
  conditions.push(...priorityCondition(args.priority));
  const dates = [
    ["due_from", "dueDate", "after", -1],
    ["due_to", "dueDate", "before", 1],
    ["created_from", "created", "after", -1],
  ] as const;
  for (const [arg, field, op, shift] of dates) {
    const given = dayIn(args[arg], arg);
    // The index means the days before or after one; people mean it too.
    if (given) conditions.push({ field, op, values: [shifted(given, shift)] });
  }
  if (args.blocked === true)
    conditions.push({ field: "blocked", op: "is", values: [true] });
  const first = Math.min(
    Math.max(Math.trunc(Number(args.limit) || 25), 1),
    MOST_ROWS,
  );
  const { rows, all } = await listed(ctx, yard, {
    projects,
    conditions,
    order: ORDERS[str(args.sort)] ?? ORDERS.changed,
    first,
  });
  if (rows.length === 0) return { text: "No issue fits that.", documents: [] };
  const line = await linesFor(ctx, yard);
  return {
    text: [
      all > rows.length
        ? `${rows.length} of ${all} issues; the others aren't shown:`
        : `${rows.length} issues:`,
      ...rows.map((row) => `- ${line(row)}`),
    ].join("\n"),
    documents: documentsOf(rows),
  };
}

const shifted = (given: string, days: number) =>
  day(
    new Date(
      Date.parse(`${given}T00:00:00Z`) + days * 86_400_000,
    ).toISOString(),
  );

async function search(args: Values, ctx: BotContext): Promise<Answer> {
  needs(ctx, PROJECT, ISSUE);
  const text = str(args.text).slice(0, 200);
  if (!text) throw new Refusal("Say what to search for.");
  const yard = await yardOf(ctx);
  const project = str(args.project)
    ? projectIn(yard, str(args.project))
    : undefined;
  const { searchIssues } = (await askIndex(
    ctx,
    `query IssueyardSearch($workspaceId: PHID!, $text: String!, $projectId: PHID) {
      searchIssues(workspaceId: $workspaceId, text: $text, projectId: $projectId, includeArchived: true, first: 50) {
        row { ${ROW} } snippet
      }
    }`,
    { workspaceId: yard.workspace.id, text, projectId: project?.id ?? null },
  )) as { searchIssues: { row: Row; snippet: string | null }[] };
  const rows = (
    await openRows(
      ctx,
      yard,
      searchIssues.map(({ row, snippet }) => ({ ...row, snippet })),
    )
  ).slice(0, 20);
  if (rows.length === 0)
    return { text: `No issue has “${text}” in it.`, documents: [] };
  const line = await linesFor(ctx, yard);
  return {
    text: [
      `The ${rows.length} best matches:`,
      ...rows.flatMap((row) => [
        `- ${line(row)}`,
        // The index marks what matched with signs of its own.
        ...(row.snippet
          ? [
              `  “${cut(row.snippet.replace(/[\uE000\uE001]/g, "").replace(/\s+/g, " "), 240)}”`,
            ]
          : []),
      ]),
    ].join("\n"),
    documents: documentsOf(rows),
  };
}

// ---- One issue ----

type RelationRow = {
  kind: string;
  source: { id: string };
  target: { id: string };
};

/** What a relation means from this issue's side. */
const SIDES: Record<string, [from: string, to: string]> = {
  BLOCKS: ["Blocks", "Blocked by"],
  DUPLICATES: ["Duplicate of", "Duplicated by"],
  RELATES: ["Related to", "Related to"],
};

/** The issues around one. What is in a restricted project isn't among them. */
async function around(ctx: BotContext, yard: Yard, issue: Issue) {
  const { issueRelations, issueChildren } = (await askIndex(
    ctx,
    `query IssueyardAround($workspaceId: PHID!, $ids: [PHID!]!) {
      issueRelations(workspaceId: $workspaceId, issueIds: $ids) {
        kind source { id } target { id }
      }
      issueChildren(workspaceId: $workspaceId, parentIds: $ids) { ${ROW} }
    }`,
    { workspaceId: yard.workspace.id, ids: [issue.id] },
  )) as { issueRelations: RelationRow[]; issueChildren: Row[] };
  const { parentId } = issue.state;
  const others = [
    ...(parentId ? [{ side: "Sub-issue of", id: parentId }] : []),
    ...issueRelations.map(({ kind, source, target }) =>
      source.id === issue.id
        ? { side: SIDES[kind][0], id: target.id }
        : { side: SIDES[kind][1], id: source.id },
    ),
  ];
  const { issuesByIds } = (
    others.length > 0
      ? await askIndex(
          ctx,
          `query IssueyardOthers($workspaceId: PHID!, $ids: [PHID!]!) {
            issuesByIds(workspaceId: $workspaceId, ids: $ids) { ${ROW} }
          }`,
          {
            workspaceId: yard.workspace.id,
            ids: [...new Set(others.map(({ id }) => id))].slice(0, 100),
          },
        )
      : { issuesByIds: [] }
  ) as { issuesByIds: Row[] };
  const known = await openRows(ctx, yard, issuesByIds);
  return {
    others: others.flatMap(({ side, id }) => {
      const row = known.find((one) => one.id === id);
      return row ? [{ side, row }] : [];
    }),
    children: await openRows(ctx, yard, issueChildren),
  };
}

async function plansOf(ctx: BotContext, issue: Issue) {
  if (!isOpen(ctx, PLAN)) return [];
  const ids = issue.state.plans
    .filter(({ deletedAt }) => !deletedAt)
    .map(({ planId }) => planId);
  const here = await lyingHere(ctx, ids);
  const found = await Promise.all(
    ids
      .filter((id) => here.has(id))
      .slice(0, 20)
      .map(async (id) => {
        const document = await documentOf(ctx, id);
        if (document?.documentType !== PLAN) return [];
        const state = document.state.global as PlanState;
        // The issue and the drive's list are written by members, who could name
        // a plan that only the bot's owner may read. The plan says whose it is.
        return state.issueId === issue.id ? [{ id, state }] : [];
      }),
  );
  return found.flat().map(({ id, state }) => ({
    id,
    state,
    ref: planRef(
      issue.key,
      state.number ??
        issue.state.plans.find(({ planId }) => planId === id)?.number,
      id,
    ),
  }));
}

const planWords = ({ state }: { state: PlanState }) =>
  `${state.reviewStatus.toLowerCase()}${state.status === "ARCHIVED" ? ", archived" : ""}`;

async function issueInFull(args: Values, ctx: BotContext): Promise<Answer> {
  needs(ctx, PROJECT, ISSUE);
  const yard = await yardOf(ctx);
  const issue = await issueIn(ctx, yard, str(args.issue));
  const { state, project } = issue;
  const [name, actor, line, nearby, plans, events] = await Promise.all([
    namesFor(ctx, yard),
    actorsFor(ctx, yard),
    linesFor(ctx, yard),
    around(ctx, yard, issue),
    plansOf(ctx, issue),
    eventsOf(ctx, yard, issue),
  ]);
  const working = latestWorking(state, new Date(ctx.now));
  const worker =
    working && yard.workspace.agents.find(({ id }) => id === working.agentId);
  const cycle = project.cycles.find(({ id }) => id === state.cycleId);
  const labels = project.labels.filter(({ id }) => state.labelIds.includes(id));
  // A deleted comment keeps its text in the document.
  const comments = state.comments.filter(
    ({ deletedAt, redactedAt }) => !deletedAt && !redactedAt,
  );
  const shown = comments.slice(-15);
  const last = events.slice(-12);
  const status = statusOf(issue);
  const text = [
    `${issue.key} ${state.title} (${issue.id})`,
    `Project: ${project.key} ${project.name}`,
    `Status: ${status ? `${status.name} (${status.category.toLowerCase()})` : "unknown"}${state.archivedAt ? ", archived" : ""}`,
    `Priority: ${state.priority.toLowerCase()}`,
    `Assigned: ${state.assignees.map(({ address, githubLogin }) => (address ? name(address) : `@${githubLogin}`)).join(", ") || "nobody"}`,
    ...some(
      "Being worked on by an agent of",
      worker && name(worker.onBehalfOf),
    ),
    ...some("Labels", labels.map((one) => one.name).join(", ")),
    ...some("Estimate", state.estimate?.toString()),
    ...some("Start", state.startDate),
    ...some("Due", state.dueDate),
    ...some("Cycle", cycle?.name),
    `Added: ${day(state.createdAt)} by ${actor(state.createdBy)}`,
    ...nearby.others.map(({ side, row }) => `${side}: ${line(row)}`),
    ...nearby.children.slice(0, 30).map((row) => `Sub-issue: ${line(row)}`),
    ...(nearby.children.length > 30
      ? [`${nearby.children.length - 30} more sub-issues`]
      : []),
    ...plans.map(
      (plan) =>
        `Plan ${plan.ref}: ${plan.state.title} (${plan.id}), ${planWords(plan)}`,
    ),
    ...state.links
      .slice(0, 20)
      .map(
        (link) =>
          `${link.kind === "PULL_REQUEST" ? "Pull request" : "Link"}: ${[link.title, link.url ?? link.key, link.state].filter(Boolean).join(", ")}`,
      ),
    ...(state.github
      ? [
          `GitHub issue: ${state.github.url}, ${state.github.state.toLowerCase()}`,
        ]
      : []),
    ...some("Files", state.attachments.map((file) => file.name).join(", ")),
    "Description:",
    cut(state.description, 5_000) || "none",
    `Comments: ${comments.length}${shown.length < comments.length ? `, the last ${shown.length}:` : ""}`,
    ...shown.map(
      (comment) =>
        `- ${day(comment.createdAt)} ${comment.github ? `@${comment.github.authorLogin} on GitHub` : actor(comment.author)}: ${cut(comment.body, 500)}`,
    ),
    `History${last.length < events.length ? `, the last ${last.length} of ${events.length}` : ""}:`,
    ...last.map(({ at, said }) => `- ${day(at)} ${said}`),
  ].join("\n");
  const near = [...nearby.others.map(({ row }) => row), ...nearby.children];
  return {
    text,
    documents: unique([
      { id: issue.id, title: `${issue.key} ${state.title}` },
      ...documentsOf(near),
      ...plans.map(({ id, ref, state: plan }) => ({
        id,
        title: `${ref} ${plan.title}`,
      })),
    ]),
  };
}

const unique = (documents: Answer["documents"]) => [
  ...new Map(documents.map((one) => [one.id, one] as const)).values(),
];

/** A plan by its issue, or by its id. */
export async function planNamed(ctx: BotContext, yard: Yard, ref: string) {
  const { planId, issueId } = await resolved(ctx, yard, ref);
  const issue = issueId ? await issueById(ctx, yard, issueId) : undefined;
  const plan = issue
    ? (await plansOf(ctx, issue)).find(({ id }) => id === planId)
    : undefined;
  if (!issue || !plan)
    throw new Refusal(
      `There is no plan “${ref.slice(0, 60)}” that a bot can see. Plans are named by their issue, such as API-12/P1.`,
    );
  return { plan, issue };
}

async function planInFull(args: Values, ctx: BotContext): Promise<Answer> {
  needs(ctx, PROJECT, ISSUE, PLAN);
  const yard = await yardOf(ctx);
  const { plan, issue } = await planNamed(ctx, yard, str(args.plan));
  const actor = await actorsFor(ctx, yard);
  const { state } = plan;
  const open = state.comments.filter(
    ({ resolvedAt, deletedAt }) => !resolvedAt && !deletedAt,
  );
  return {
    text: [
      `Plan ${plan.ref} ${state.title} (${plan.id}), ${planWords(plan)}`,
      `For ${issue.key} ${issue.state.title} (${issue.id})`,
      `Changed: ${day(state.updatedAt)} by ${actor(state.updatedBy)}`,
      cut(state.body, 11_000),
      `Open comments: ${open.length}`,
      ...open
        .slice(-10)
        .map(({ author, body }) => `- ${actor(author)}: ${cut(body, 300)}`),
    ].join("\n"),
    documents: [
      { id: plan.id, title: `${plan.ref} ${state.title}` },
      { id: issue.id, title: `${issue.key} ${issue.state.title}` },
    ],
  };
}

// ---- What changed ----

const MOST_CHANGED = 25;
const MOST_EVENTS = 6;
const WEEK = 7 * 86_400_000;

async function changes(args: Values, ctx: BotContext): Promise<Answer> {
  needs(ctx, PROJECT, ISSUE);
  const yard = await yardOf(ctx);
  const projects = projectsIn(yard, args.project);
  const since =
    dayIn(args.since, "since") ?? day(new Date(ctx.now - WEEK).toISOString());
  const from = `${since}T00:00:00.000Z`;
  if (projects.length === 0)
    return { text: "There are no projects yet.", documents: [] };
  const { rows, all } = await listed(ctx, yard, {
    projects,
    conditions: [
      { field: "updated", op: "after", values: [shifted(since, -1)] },
    ],
    archived: true,
    order: ORDERS.changed,
    first: MOST_CHANGED,
  });
  if (rows.length === 0)
    return { text: `No issue has changed since ${since}.`, documents: [] };
  const line = await linesFor(ctx, yard);
  const told = await Promise.all(
    rows.map(async (row) => {
      const issue = await issueById(ctx, yard, row.id);
      const events = issue ? await eventsOf(ctx, yard, issue, from) : [];
      const last = events.slice(-MOST_EVENTS);
      return [
        `- ${line(row)}`,
        ...(last.length < events.length
          ? [`  (${events.length - last.length} earlier changes)`]
          : []),
        ...last.map(({ at, said }) => `  ${day(at)} ${said}`),
      ];
    }),
  );
  return {
    text: [
      all > rows.length
        ? `${all} issues have changed since ${since}. The ${rows.length} that changed last:`
        : `${all} issues have changed since ${since}:`,
      ...told.flat(),
    ].join("\n"),
    documents: documentsOf(rows),
  };
}

// ---- The tools ----

type Parameter = Record<string, unknown>;
export const parameters = (
  properties: Record<string, Parameter>,
  required: string[] = [],
) => ({ type: "object", properties, required });
export const text = (description?: string): Parameter => ({
  type: "string",
  ...(description ? { description } : {}),
});
export const list = (description: string): Parameter => ({
  type: "array",
  description,
  items: { type: "string" },
});

/** A refusal is an answer: two failures would close Issueyard for the question. */
const tool = (
  name: string,
  description: string,
  shape: object,
  run: BotTool["run"],
): BotTool => ({
  name,
  description,
  parameters: shape,
  reads: true,
  run: async (args, ctx) => {
    try {
      return await run(args, ctx);
    } catch (error) {
      if (error instanceof Refusal)
        return { text: error.message, documents: [] };
      throw error;
    }
  },
});

const SAVED_KINDS: Record<string, SavedType> = {
  initiative: INITIATIVE,
  view: VIEW,
  dashboard: DASHBOARD,
};
const KINDS_SAID = Object.keys(SAVED_KINDS).join(", ");

const PROJECT_REF = text("Key or name; all if left out");

export const TOOLS: BotTool[] = [
  tool(
    "issueyard_overview",
    "The workspace: its projects with their open issues, initiatives, views, dashboards and members.",
    parameters({}),
    overview,
  ),
  tool(
    "issueyard_project",
    "One project: its statuses, labels, cycles, lead and repositories.",
    parameters({ project: text("Key or name") }, ["project"]),
    projectInFull,
  ),
  tool(
    "issueyard_saved",
    "An initiative, a view or a dashboard in full.",
    parameters(
      {
        kind: { type: "string", enum: Object.keys(SAVED_KINDS) },
        name: text("Or its id"),
      },
      ["kind", "name"],
    ),
    savedInFull,
  ),
  tool(
    "issueyard_issues",
    "Lists issues by project, status, person, label, priority or date. Without a status, the open ones.",
    parameters({
      project: PROJECT_REF,
      status: text(
        "A status by name, or open, closed, all, backlog, unstarted, started, completed, canceled",
      ),
      assignee: text("A member's name, or nobody"),
      label: text(),
      priority: { type: "string", enum: PRIORITIES },
      blocked: { type: "boolean", description: "Only blocked ones" },
      due_from: text("YYYY-MM-DD"),
      due_to: text("YYYY-MM-DD"),
      created_from: text("YYYY-MM-DD"),
      sort: { type: "string", enum: Object.keys(ORDERS) },
      limit: { type: "integer", minimum: 1, maximum: MOST_ROWS },
    }),
    issues,
  ),
  tool(
    "issueyard_search",
    "Finds issues by words in their title, description or comments, closed and archived ones too.",
    parameters({ text: text("A few words"), project: PROJECT_REF }, ["text"]),
    search,
  ),
  tool(
    "issueyard_issue",
    "One issue in full: who works on it, what blocks it, description, comments, sub-issues, plans, pull requests and history.",
    parameters({ issue: text("Its key, such as API-12, or its id") }, [
      "issue",
    ]),
    issueInFull,
  ),
  tool(
    "issueyard_plan",
    "The text of a plan for an issue, with its open comments.",
    parameters({ plan: text("Such as API-12/P1, or its id") }, ["plan"]),
    planInFull,
  ),
  tool(
    "issueyard_changes",
    "Which issues changed since a day, and what was changed on them.",
    parameters({
      since: text("YYYY-MM-DD; a week ago if left out"),
      project: PROJECT_REF,
    }),
    changes,
  ),
];
