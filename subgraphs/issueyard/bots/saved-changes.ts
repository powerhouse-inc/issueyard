/**
 * What a bot may do to initiatives, plans, saved views and dashboards once
 * somebody allows it: make one, or change one. As in the app that takes a
 * member. The actions are signed by the Switchboard, so what a document only
 * takes from its own maker, a private view, can't be made here.
 */
import type { Action } from "document-model";
import { Dashboard as DashboardModel } from "../../../document-models/dashboard/index.js";
import { dashboardPolicy } from "../../../document-models/dashboard/policy.js";
import { Initiative as InitiativeModel } from "../../../document-models/initiative/index.js";
import { initiativePolicy } from "../../../document-models/initiative/policy.js";
import { Plan as PlanModel } from "../../../document-models/plan/index.js";
import { planPolicy } from "../../../document-models/plan/policy.js";
import { parseJsonObject } from "../../../document-models/shared/rules.js";
import { View as ViewModel } from "../../../document-models/view/index.js";
import { viewPolicy } from "../../../document-models/view/policy.js";
import { Refusal, type CardLine, type Done, type Values } from "./agreement.js";
import {
  cardTitle,
  changeable,
  idFrom,
  isGone,
  isSeen,
  labelled,
  MOST_SAID,
  newDocument,
  oneLine,
  plainName,
  pieces,
  priorityIn,
  send,
  short,
  throughBot,
  wasSent,
  WHICH_ISSUE,
  type Carrying,
  type Kind,
  type NewType,
} from "./changes.js";
import { pageAt } from "./projects.js";
import {
  filtersOf,
  filtersSaid,
  savedIn,
  savedOf,
  widgetName,
  WIDGETS,
  widgetSaid,
  type Condition,
  type Filters,
  type Saved,
  type SavedType,
  type Widget,
} from "./saved.js";
import {
  dayIn,
  list,
  parameters,
  planNamed,
  PRIORITIES,
  savedFilters,
  str,
  strings,
  text,
} from "./tools.js";
import {
  DASHBOARD,
  INITIATIVE,
  ISSUE,
  lyingHere,
  memberIn,
  namesFor,
  PLAN,
  PROJECT,
  projectIn,
  VIEW,
  type Project,
  type Yard,
} from "./yard.js";

const EVERYBODY: CardLine = {
  label: "Who sees it",
  after: "Everybody in the workspace",
};

/** Adds a document with its first action; a repeat goes on where it stopped. */
async function put(
  ctx: Carrying,
  yard: Yard,
  type: NewType,
  title: string,
  at: string,
  begin: Action,
): Promise<string> {
  const document = await newDocument(ctx, yard, type, "document", title, at);
  const { id } = document.header;
  if (!(await lyingHere(ctx, [id])).has(id))
    await ctx.writer.add(document, ctx.driveId);
  if (!(await wasSent(ctx, id, "begin", at)))
    await send(ctx, id, "begin", [begin]);
  return id;
}

const now = () => new Date().toISOString();

function calledIn(value: unknown, what: string, most: number): string {
  const name = oneLine(value);
  if (!isSeen(name) || name.length > most)
    throw new Refusal(`${what} needs a name of up to ${most} letters.`);
  return name;
}

/**
 * The bot looks first, but two of one name would still be easy to make. Once
 * it is being carried out, the one there may be its own from before a stop.
 */
async function notThereYet(
  ctx: Parameters<Kind["work"]>[1],
  yard: Yard,
  type: SavedType,
  name: string,
  project?: Project,
) {
  if (ctx.changeId) return;
  const same = (await savedOf(ctx, yard, type)).find(
    (one) =>
      one.name.toLowerCase() === name.toLowerCase() &&
      one.project?.id === project?.id,
  );
  if (same)
    throw new Refusal(
      `There is one called “${same.name}” already. Change that one, or choose another name.`,
    );
}

/** Lines of what changes, and the actions that change it. */
function changing() {
  const lines: CardLine[] = [];
  const makers: (() => Action)[] = [];
  return {
    lines,
    makers,
    differs: (
      label: string,
      before: string,
      after: string,
      make: () => Action,
    ) => {
      if (before === after) return;
      lines.push({ label, before: before || "none", after: after || "none" });
      makers.push(make);
    },
  };
}

const nothingToDo = (name: string) =>
  new Refusal(`“${name}” is like that already, so there is nothing to change.`);

const some = (label: string, after: string | null | undefined): CardLine[] =>
  after ? [{ label, after }] : [];

/** Changes one that is there, as its card said. */
const changed =
  (
    one: { id: string; name: string },
    makers: (() => Action)[],
    links: Done["links"],
    name = one.name,
  ) =>
  async (ctx: Carrying): Promise<Done> => {
    await send(
      ctx,
      one.id,
      "change",
      makers.map((make) => make()),
    );
    return {
      text: `Changed ${name}.`,
      documents: [{ id: one.id, title: name }],
      links,
    };
  };

// ---- Initiatives ----

const INITIATIVE_STATUSES = [
  "proposed",
  "planned",
  "active",
  "completed",
  "canceled",
];
const MOST_INITIATIVE_TITLE = 200;

function initiativeStatusIn(value: unknown) {
  const status = str(value).toLowerCase();
  if (status && !INITIATIVE_STATUSES.includes(status))
    throw new Refusal(
      `The status of an initiative is one of: ${INITIATIVE_STATUSES.join(", ")}.`,
    );
  return (status.toUpperCase() || undefined) as
    | Saved<typeof INITIATIVE>["state"]["status"]
    | undefined;
}

const keysOf = (projects: readonly Project[]) =>
  projects.map(({ key }) => key).join(", ");

const initiativePage = (yard: Yard, id: string) => [
  { label: "Open the initiative", at: pageAt(yard, "initiatives", id) },
];

const saveInitiative: Kind = {
  name: "issueyard_initiative",
  label: "Make or change an initiative",
  about:
    "A goal over projects, with its status, owner, dates and projects. Everybody in the workspace sees it.",
  description:
    "Makes an initiative, or changes the one named in initiative. See issueyard_overview first. Give only what was said. issueyard_update_issue puts an issue into one.",
  parameters: parameters({
    initiative: text("Its title, to change it"),
    title: text(),
    description: text("Markdown; for a new one"),
    status: { type: "string", enum: INITIATIVE_STATUSES },
    priority: { type: "string", enum: PRIORITIES },
    owner: text("A member's name, or none"),
    start_date: text("YYYY-MM-DD, or none"),
    target_date: text("YYYY-MM-DD, or none"),
    add_projects: list("Keys or names"),
    remove_projects: list("Keys or names"),
  }),
  careful: false,
  least: "MEMBER",
  types: [PROJECT, INITIATIVE],
  work: async (args, ctx, yard) => {
    const { actions } = InitiativeModel;
    const name = await namesFor(ctx, yard);
    const one = str(args.initiative)
      ? await savedIn(ctx, yard, INITIATIVE, str(args.initiative))
      : undefined;
    const title =
      str(args.title) || !one
        ? calledIn(args.title, "An initiative", MOST_INITIATIVE_TITLE)
        : one.name;
    const description = str(args.description);
    if (one && description)
      throw new Refusal(
        "The description of an initiative that is there is changed with issueyard_rewrite_description.",
      );
    const { state } = one ?? {};
    const status =
      initiativeStatusIn(args.status) ?? state?.status ?? "PLANNED";
    const priority = str(args.priority)
      ? priorityIn(args.priority)
      : (state?.priority ?? "NONE");
    const owner = isGone(args.owner)
      ? null
      : str(args.owner)
        ? (await memberIn(ctx, yard, str(args.owner))).address
        : (state?.ownerAddress ?? null);
    const dateIn = (value: unknown, what: string, was?: string | null) =>
      isGone(value) ? null : (dayIn(value, what) ?? was ?? null);
    const startDate = dateIn(args.start_date, "start_date", state?.startDate);
    const targetDate = dateIn(
      args.target_date,
      "target_date",
      state?.targetDate,
    );
    if (startDate && targetDate && targetDate < startDate)
      throw new Refusal("An initiative can't end before it starts.");
    // Projects that a bot can't see stay in it, and nothing is said of them.
    const had = yard.projects.filter(({ id }) =>
      state?.projectIds.includes(id),
    );
    const named = (value: unknown) =>
      strings(value).map((ref) => projectIn(yard, ref));
    const minus = named(args.remove_projects);
    const plus = named(args.add_projects);
    // As the app offers them.
    for (const { key, archivedAt, features } of plus) {
      if (archivedAt) throw new Refusal(`The project ${key} is archived.`);
      if (!features.initiatives)
        throw new Refusal(
          `The project ${key} has initiatives turned off. An admin turns them on in Issueyard: open ${key}, Settings, Features.`,
        );
    }
    const has = yard.projects.filter(
      (project) =>
        plus.includes(project) ||
        (had.includes(project) && !minus.includes(project)),
    );

    if (!one) {
      await notThereYet(ctx, yard, INITIATIVE, title);
      return {
        title: cardTitle("Make the initiative ", title),
        lines: [
          { label: "Initiative", after: title },
          ...pieces("Description", description),
          { label: "Status", after: status.toLowerCase() },
          ...(priority === "NONE"
            ? []
            : some("Priority", priority.toLowerCase())),
          ...some("Owner", owner && name(owner)),
          ...some("Start", startDate),
          ...some("Target", targetDate),
          ...some("Projects", keysOf(has)),
          EVERYBODY,
        ],
        on: null,
        from: [owner, has.map(({ id }) => id)],
        carryOut: async (change, at) => {
          const id = await put(
            change,
            yard,
            {
              type: INITIATIVE,
              model: InitiativeModel,
              policy: initiativePolicy,
            },
            title,
            at,
            actions.initInitiative({
              title,
              description,
              revisionId: idFrom(change.changeId, "revision"),
              status,
              priority,
              ownerAddress: owner,
              startDate,
              targetDate,
              projectIds: has.map((project) => project.id),
              at: now(),
            }),
          );
          return {
            text: `Made the initiative ${title}.`,
            documents: [{ id, title }],
            links: initiativePage(yard, id),
          };
        },
      };
    }

    const { state: was } = one;
    const { lines, makers, differs } = changing();
    differs("Title", was.title, title, () =>
      actions.setInitiativeTitle({ title, at: now() }),
    );
    differs("Status", was.status.toLowerCase(), status.toLowerCase(), () =>
      actions.setInitiativeStatus({ status, at: now() }),
    );
    differs(
      "Priority",
      was.priority.toLowerCase(),
      priority.toLowerCase(),
      () => actions.setInitiativePriority({ priority, at: now() }),
    );
    if ((was.ownerAddress ?? null) !== owner) {
      lines.push({
        label: "Owner",
        before: was.ownerAddress ? name(was.ownerAddress) : "none",
        after: owner ? name(owner) : "none",
      });
      makers.push(() =>
        actions.setInitiativeOwner({ ownerAddress: owner, at: now() }),
      );
    }
    differs("Start", was.startDate ?? "", startDate ?? "", () =>
      actions.setInitiativeDates({ startDate, targetDate, at: now() }),
    );
    differs("Target", was.targetDate ?? "", targetDate ?? "", () =>
      actions.setInitiativeDates({ startDate, targetDate, at: now() }),
    );
    if (keysOf(had) !== keysOf(has)) {
      lines.push({
        label: "Projects",
        before: keysOf(had) || "none",
        after: keysOf(has) || "none",
      });
      for (const { id: projectId } of has.filter((it) => !had.includes(it)))
        makers.push(() =>
          actions.addInitiativeProject({ projectId, at: now() }),
        );
      for (const { id: projectId } of had.filter((it) => !has.includes(it)))
        makers.push(() =>
          actions.removeInitiativeProject({ projectId, at: now() }),
        );
    }
    if (makers.length === 0) throw nothingToDo(one.name);
    return {
      title: cardTitle("Change the initiative ", one.name),
      lines: [{ label: "Initiative", after: one.name }, ...lines],
      on: one,
      from: [owner, startDate, targetDate, has.map(({ id }) => id)],
      carryOut: changed(one, makers, initiativePage(yard, one.id), title),
    };
  },
};

// ---- Plans ----

const MOST_PLAN_TITLE = 500;

const savePlan: Kind = {
  name: "issueyard_save_plan",
  label: "Write or change a plan",
  about:
    "The plan of an issue: a text on how it is to be done. Issueyard keeps the earlier texts of a plan.",
  description:
    "Writes a plan for an issue, or changes the one named in plan. Read that with issueyard_plan first: text takes the place of all of it.",
  parameters: parameters({
    issue: text("For a new plan: the key of its issue"),
    plan: text("Such as API-12/P1, to change it"),
    title: text(),
    text: text("The whole text, Markdown"),
  }),
  careful: false,
  least: "MEMBER",
  types: [PROJECT, ISSUE, PLAN],
  work: async (args, ctx, yard) => {
    const body = str(args.text);
    const by = (change: Carrying) =>
      labelled(`${plainName(change.by.asker)}, ${throughBot(change)}`);
    if (!str(args.plan)) {
      const issue = await changeable(ctx, yard, args.issue);
      const title = calledIn(args.title, "A plan", MOST_PLAN_TITLE);
      if (!body) throw new Refusal("Say what the plan is.");
      return {
        title: cardTitle("Write the plan ", title, ` for ${issue.key}`),
        lines: [
          { label: "Issue", after: `${issue.key} ${issue.state.title}` },
          { label: "Plan", after: title },
          ...pieces("Text", body),
          EVERYBODY,
        ],
        on: null,
        from: issue.id,
        carryOut: async (change, at) => {
          const id = await put(
            change,
            yard,
            { type: PLAN, model: PlanModel, policy: planPolicy },
            title,
            at,
            PlanModel.actions.initPlan({
              issueId: issue.id,
              title,
              body,
              revisionId: idFrom(change.changeId, "revision"),
              actorLabel: by(change),
              at: now(),
            }),
          );
          return {
            text: `Wrote the plan ${short(title, MOST_SAID)} for ${issue.key}.`,
            documents: [
              { id, title },
              { id: issue.id, title: `${issue.key} ${issue.state.title}` },
            ],
          };
        },
      };
    }

    const { plan, issue } = await planNamed(ctx, yard, str(args.plan));
    await changeable(ctx, yard, issue.id);
    const { state, ref } = plan;
    if (state.status === "ARCHIVED")
      throw new Refusal(
        `The plan ${ref} is archived. Somebody has to restore it in Issueyard first.`,
      );
    const title = str(args.title)
      ? calledIn(args.title, "A plan", MOST_PLAN_TITLE)
      : state.title;
    const isNew = body !== "" && body !== state.body;
    if (title === state.title && !isNew)
      throw nothingToDo(`${ref} ${state.title}`);
    return {
      title: cardTitle(`Change the plan ${ref} `, state.title),
      lines: [
        { label: "Plan", after: `${ref} ${state.title}` },
        ...(title === state.title
          ? []
          : [{ label: "Title", before: state.title, after: title }]),
        ...(isNew
          ? [
              {
                label: "Takes the place of",
                after: `The text of ${state.body.length.toLocaleString("en")} letters that is there now; Issueyard keeps it among the plan's earlier ones`,
              },
              ...pieces("New text", body),
            ]
          : []),
      ],
      on: plan,
      from: state.revisionId,
      carryOut: async (change) => {
        await send(change, plan.id, "change", [
          PlanModel.actions.updatePlan({
            expectedRevision: state.revision,
            expectedRevisionId: state.revisionId,
            revisionId: idFrom(change.changeId, "revision"),
            title,
            ...(isNew ? { body } : {}),
            actorLabel: by(change),
            at: now(),
          }),
        ]);
        return {
          text: `Changed the plan ${ref}.`,
          documents: [
            { id: plan.id, title: `${ref} ${title}` },
            { id: issue.id, title: `${issue.key} ${issue.state.title}` },
          ],
        };
      },
    };
  },
};

// ---- Views ----

const MOST_SAVED_NAME = 60;
const LAYOUTS = ["board", "table", "timeline", "calendar"];
const GROUPS = [
  "none",
  "status",
  "project",
  "assignee",
  "priority",
  "cycle",
  "initiative",
];
const SORTS: Record<string, "asc" | "desc"> = {
  manual: "asc",
  priority: "asc",
  dueDate: "asc",
  title: "asc",
  created: "desc",
  updated: "desc",
};

/** What a view, or a part of a dashboard, keeps in. */
const FILTERS = {
  status: text("By name, or open, closed, all, started"),
  label: text(),
  priority: { type: "string", enum: PRIORITIES },
  assignee: text("A member's name, or nobody"),
  blocked: { type: "boolean" },
  overdue: { type: "boolean" },
};
/** Many models fill in every field; “all” is how to say that nothing is left out. */
const isFiltered = (args: Values) =>
  Object.keys(FILTERS).some((name) => args[name] === true || str(args[name]));

const scopeOf = (project: Project | undefined) =>
  project
    ? { kind: "PROJECT" as const, projectId: project.id }
    : { kind: "WORKSPACE" as const, projectId: null };

const scopeSaid = (project: Project | undefined) =>
  project ? `${project.key} ${project.name}` : "The whole workspace";

function projectNamed(yard: Yard, ref: unknown): Project | undefined {
  if (!str(ref)) return undefined;
  const project = projectIn(yard, str(ref));
  if (project.archivedAt)
    throw new Refusal(`The project ${project.key} is archived.`);
  return project;
}

/** Where a new tab goes: after all the others of its place. */
const lastPosition = (
  all: readonly Saved<typeof VIEW | typeof DASHBOARD>[],
  project: Project | undefined,
) =>
  Math.max(
    0,
    ...all
      .filter((one) => one.project?.id === project?.id)
      .map(({ state }) => state.position),
  ) + 1;

const viewPage = (yard: Yard, id: string, project: Project | undefined) => [
  {
    label: "Open the view",
    at: pageAt(yard, project?.key ?? "all", "view", id),
  },
];

function oneOf(value: unknown, all: readonly string[], what: string) {
  const given = str(value);
  const found = all.find((one) => one.toLowerCase() === given.toLowerCase());
  if (given && !found)
    throw new Refusal(`${what} is one of: ${all.join(", ")}.`);
  return found;
}

const saveView: Kind = {
  name: "issueyard_view",
  label: "Make or change a view",
  about:
    "A saved list of issues that everybody in the workspace sees as a tab: what is in it, and how it is shown.",
  description:
    "Saves a view that everybody sees, or changes the one named in view. Without filters it has all issues; filters that are given take the place of all it had. A view for one person alone is made by that person in Issueyard.",
  parameters: parameters({
    view: text("Its name, to change it"),
    everybody: {
      type: "boolean",
      description: "For a new one: true only if it was asked for all to see",
    },
    project: text("For a new one: key or name; else over all projects"),
    name: text(),
    layout: { type: "string", enum: LAYOUTS },
    group_by: { type: "string", enum: GROUPS },
    sort: { type: "string", enum: Object.keys(SORTS) },
    ...FILTERS,
  }),
  careful: false,
  least: "MEMBER",
  types: [PROJECT, ISSUE, VIEW],
  work: async (args, ctx, yard) => {
    const { actions } = ViewModel;
    const called = await namesFor(ctx, yard);
    const one = str(args.view)
      ? await savedIn(ctx, yard, VIEW, str(args.view))
      : undefined;
    // The app keeps a private view for whoever signed it: that would be the Switchboard.
    if (!one && args.everybody !== true)
      throw new Refusal(
        "A view that only one person sees belongs to whoever makes it, so that person saves it in Issueyard, with the + beside the tabs. Here one can be made that everybody in the workspace sees, if that is wanted: ask.",
      );
    const project = one ? one.project : projectNamed(yard, args.project);
    const name =
      str(args.name) || !one
        ? calledIn(args.name, "A view", MOST_SAVED_NAME)
        : one.name;
    const layout =
      oneOf(args.layout, LAYOUTS, "A layout") ??
      one?.state.layout.toLowerCase() ??
      "board";
    const filters = JSON.stringify(
      isFiltered(args) || !one
        ? filtersOf(await savedFilters(args, ctx, yard, project))
        : (parseJsonObject(one.state.filters) ?? {}),
    );
    const group = oneOf(args.group_by, GROUPS, "A group");
    const sort = oneOf(args.sort, Object.keys(SORTS), "An order");
    if (group === "project" && project)
      throw new Refusal("A view of one project can't be grouped by project.");
    if ((group || sort) && layout === "calendar")
      throw new Refusal("A calendar has no groups and no order.");
    // The app fills in what isn't there, for each layout by itself.
    const had = (one && parseJsonObject(one.state.display)) ?? { version: 1 };
    const own = (had[layout] ?? {}) as {
      group?: string;
      ordering?: { field?: string };
    };
    const display =
      group || sort
        ? JSON.stringify({
            ...had,
            [layout]: {
              ...own,
              ...(group ? { group } : {}),
              ...(sort
                ? { ordering: { field: sort, direction: SORTS[sort] } }
                : {}),
            },
          })
        : JSON.stringify(had);
    const said = (stored: unknown) => filtersSaid(stored, project, called);

    if (!one) {
      await notThereYet(ctx, yard, VIEW, name, project);
      return {
        title: cardTitle("Save the view ", name),
        lines: [
          { label: "View", after: name },
          { label: "Of", after: scopeSaid(project) },
          { label: "Shows", after: said(filters) },
          { label: "As", after: layout },
          ...some("Grouped by", group),
          ...some("In the order of", sort),
          EVERYBODY,
        ],
        on: null,
        from: [project?.id, filters, display],
        carryOut: async (change, at) => {
          const id = await put(
            change,
            yard,
            { type: VIEW, model: ViewModel, policy: viewPolicy },
            name,
            at,
            actions.initView({
              name,
              icon: null,
              scope: scopeOf(project),
              layout: layout.toUpperCase() as "BOARD",
              filters,
              display,
              private: false,
              position: lastPosition(await savedOf(ctx, yard, VIEW), project),
              at: now(),
            }),
          );
          return {
            text: `Saved the view ${name}. Everybody in the workspace sees it.`,
            documents: [{ id, title: name }],
            links: viewPage(yard, id, project),
          };
        },
      };
    }

    const { lines, makers, differs } = changing();
    differs("Name", one.name, name, () =>
      actions.setViewName({ name, at: now() }),
    );
    if (isFiltered(args) && said(one.state.filters) !== said(filters)) {
      lines.push({
        label: "Shows",
        before: said(one.state.filters),
        after: said(filters),
      });
      makers.push(() => actions.setViewFilters({ filters, at: now() }));
    }
    differs("As", one.state.layout.toLowerCase(), layout, () =>
      actions.setViewLayout({
        layout: layout.toUpperCase() as "BOARD",
        at: now(),
      }),
    );
    const isShownAnew =
      (group !== undefined && group !== own.group) ||
      (sort !== undefined && sort !== own.ordering?.field);
    if (isShownAnew) {
      lines.push(
        ...some("Grouped by", group),
        ...some("In the order of", sort),
      );
      makers.push(() => actions.setViewDisplay({ display, at: now() }));
    }
    if (makers.length === 0) throw nothingToDo(one.name);
    return {
      title: cardTitle("Change the view ", one.name),
      lines: [
        { label: "View", after: one.name },
        ...lines,
        { ...EVERYBODY, label: "Changes for" },
      ],
      on: one,
      from: [one.state.filters, one.state.display, filters, display],
      carryOut: changed(one, makers, viewPage(yard, one.id, project), name),
    };
  },
};

// ---- Dashboards ----

const COLUMNS = 12;
const MOST_WIDGETS = 50;
const MOST_ADDED = 12;
const BREAKDOWNS = ["status", "priority", "assignee", "label", "project"];
const OPEN: Condition = {
  field: "statusCategory",
  op: "is_not",
  values: ["COMPLETED", "CANCELED"],
};
const UNFILTERED = ["burnup", "initiative_progress", "github_sync_health"];

/** The first place from the top where it fits beside what is there. */
export function placeFor(
  there: readonly Pick<Widget, "x" | "y" | "w" | "h">[],
  { w, h }: { w: number; h: number },
): { x: number; y: number } {
  for (let y = 0; ; y++)
    for (let x = 0; x + w <= COLUMNS; x++)
      if (
        there.every(
          (one) =>
            x >= one.x + one.w ||
            one.x >= x + w ||
            y >= one.y + one.h ||
            one.y >= y + h,
        )
      )
        return { x, y };
}

type NewWidget = Omit<Widget, "id">;

const dashboardPage = (
  yard: Yard,
  id: string,
  project: Project | undefined,
) => [
  {
    label: "Open the dashboard",
    at: pageAt(yard, ...(project ? [project.key] : []), "dashboards", id),
  },
];

const saveDashboard: Kind = {
  name: "issueyard_dashboard",
  label: "Make or change a dashboard",
  about:
    "Numbers and charts of issues on a page that everybody in the workspace sees, and what is on it.",
  description:
    "Makes a dashboard, or changes the one named in dashboard. Everybody in the workspace sees it. See issueyard_saved for what is on it.",
  parameters: parameters({
    dashboard: text("Its name, to change it"),
    project: text("For a new one: key or name; else over all projects"),
    name: text(),
    add: {
      type: "array",
      items: parameters(
        {
          show: { type: "string", enum: Object.keys(WIDGETS) },
          title: text(),
          by: {
            type: "string",
            enum: BREAKDOWNS,
            description: "For breakdown",
          },
          ...FILTERS,
        },
        ["show"],
      ),
    },
    remove: list("Titles of what comes off"),
  }),
  careful: false,
  least: "MEMBER",
  types: [PROJECT, ISSUE, DASHBOARD],
  work: async (args, ctx, yard) => {
    const { actions } = DashboardModel;
    const called = await namesFor(ctx, yard);
    const one = str(args.dashboard)
      ? await savedIn(ctx, yard, DASHBOARD, str(args.dashboard))
      : undefined;
    const project = one ? one.project : projectNamed(yard, args.project);
    const name =
      str(args.name) || !one
        ? calledIn(args.name, "A dashboard", MOST_SAVED_NAME)
        : one.name;

    let kept: Widget[] = [...(one?.state.widgets ?? [])];
    const gone: Widget[] = [];
    for (const ref of strings(args.remove)) {
      const lower = ref.toLowerCase();
      const found = kept.filter(
        (widget) =>
          widgetName(widget).toLowerCase() === lower || widget.type === lower,
      );
      if (found.length !== 1)
        throw new Refusal(
          `${found.length === 0 ? "There is nothing" : "There is more than one thing"} called “${ref.slice(0, 80)}” on it. There are: ${kept.map(widgetName).join(", ") || "none"}.`,
        );
      gone.push(found[0]);
      kept = kept.filter((widget) => widget !== found[0]);
    }

    const given = (args.add ?? []) as Values[];
    if (given.length > MOST_ADDED || kept.length + given.length > MOST_WIDGETS)
      throw new Refusal(
        `Up to ${MOST_ADDED} can be added at once, and ${MOST_WIDGETS} fit on a dashboard.`,
      );
    const added: NewWidget[] = [];
    for (const wanted of given) {
      const type = oneOf(wanted.show, Object.keys(WIDGETS), "What it shows");
      if (!type) throw new Refusal("Say what it shows.");
      const by = oneOf(wanted.by, BREAKDOWNS, "A group");
      if (by === "project" && project)
        throw new Refusal(
          "A dashboard of one project can't group issues by project.",
        );
      if (UNFILTERED.includes(type) && isFiltered(wanted))
        throw new Refusal(
          `${WIDGETS[type].called} has no filters: leave them out.`,
        );
      const conditions = isFiltered(wanted)
        ? await savedFilters(wanted, ctx, yard, project)
        : type === "issue_count"
          ? [OPEN]
          : [];
      const filters: Filters | undefined = UNFILTERED.includes(type)
        ? undefined
        : filtersOf(conditions);
      const { w, h } = WIDGETS[type];
      const called = oneLine(wanted.title);
      const title = isSeen(called) ? short(called, MOST_SAVED_NAME) : null;
      added.push({
        type,
        title,
        w,
        h,
        ...placeFor([...kept, ...added], { w, h }),
        config: JSON.stringify({
          version: 1,
          ...(type === "breakdown"
            ? { by: (by ?? (project ? "status" : "project")).toUpperCase() }
            : {}),
          ...(filters ? { filters } : {}),
        }),
      });
    }
    const said = (widget: NewWidget) =>
      widgetSaid(widget as Widget, project, called);
    const withIds = (changeId: string): Widget[] => [
      ...kept,
      ...added.map((widget, at) => ({
        ...widget,
        id: idFrom(changeId, `widget ${at}`),
      })),
    ];
    const plus = added.map((widget, at) => ({
      label: `New on it (${at + 1})`,
      after: said(widget),
    }));

    if (!one) {
      await notThereYet(ctx, yard, DASHBOARD, name, project);
      return {
        title: cardTitle("Make the dashboard ", name),
        lines: [
          { label: "Dashboard", after: name },
          { label: "Of", after: scopeSaid(project) },
          ...(plus.length > 0
            ? plus
            : [{ label: "On it", after: "Nothing yet" }]),
          EVERYBODY,
        ],
        on: null,
        from: [project?.id, added],
        carryOut: async (change, at) => {
          const id = await put(
            change,
            yard,
            { type: DASHBOARD, model: DashboardModel, policy: dashboardPolicy },
            name,
            at,
            actions.initDashboard({
              name,
              icon: null,
              scope: scopeOf(project),
              position: lastPosition(
                await savedOf(ctx, yard, DASHBOARD),
                project,
              ),
              widgets: withIds(change.changeId),
              at: now(),
            }),
          );
          return {
            text: `Made the dashboard ${name}. Everybody in the workspace sees it.`,
            documents: [{ id, title: name }],
            links: dashboardPage(yard, id, project),
          };
        },
      };
    }

    const lines: CardLine[] = [
      ...(name === one.name
        ? []
        : [{ label: "Name", before: one.name, after: name }]),
      ...plus,
      ...some("Comes off", gone.map(widgetName).join(", ")),
    ];
    if (lines.length === 0) throw nothingToDo(one.name);
    return {
      title: cardTitle("Change the dashboard ", one.name),
      lines: [
        { label: "Dashboard", after: one.name },
        ...lines,
        { ...EVERYBODY, label: "Changes for" },
      ],
      on: one,
      from: [one.state.layoutRevision, added, gone.map(({ id }) => id)],
      carryOut: (change) =>
        changed(
          one,
          [
            ...(name === one.name
              ? []
              : [() => actions.setDashboardDetails({ name, at: now() })]),
            ...(added.length + gone.length > 0
              ? [
                  () =>
                    actions.setLayout({
                      widgets: withIds(change.changeId),
                      expectedRevision: one.state.layoutRevision,
                      at: now(),
                    }),
                ]
              : []),
          ],
          dashboardPage(yard, one.id, project),
          name,
        )(change),
    };
  },
};

export const SAVED_KINDS: Kind[] = [
  saveInitiative,
  savePlan,
  saveView,
  saveDashboard,
];
