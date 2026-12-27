/**
 * What a bot may do to projects once somebody allows it: make one, with its
 * first issues on the same card, and change its details, labels and statuses.
 * Both take an admin, as in the app: the owner of the bot, and whoever allows
 * it. A project is made by Issueyard's own `createProject`, in the name of
 * the bot's owner. A restricted one has members to choose, so it stays with
 * people.
 */
import { projectDefaults } from "../../../document-models/project/defaults.js";
import { Project as ProjectModel } from "../../../document-models/project/index.js";
import {
  DESCRIPTION_MAX,
  isProjectKey,
  LABEL_NAME_MAX,
  NAME_MAX,
  sameName,
  STATUS_NAME_MAX,
} from "../../../document-models/project/v1/rules.js";
import {
  isHexColor,
  isImageIcon,
} from "../../../document-models/shared/rules.js";
import { cycleState, overlaps } from "../../../packages/planning/src/index.js";
import { CLIENT_VERSION } from "../../../packages/agent-client/src/version.js";
import { defaultLabelColor } from "../../../processors/agent-gateway/index.js";
import { keyHolder } from "../../../processors/allocator/index.js";
import type { Action } from "document-model";
import {
  Refusal,
  type BotContext,
  type CardLine,
  type Done,
  type Values,
} from "./agreement.js";
import {
  addAll,
  basisOf,
  idFrom,
  isGone,
  isSeen,
  linesOf,
  mayWriteHere,
  newIssueFrom,
  notArchived,
  numbersCame,
  oneLine,
  pause,
  pieces,
  send,
  wasSent,
  WHICH_PROJECT,
  cardTitle,
  type Carrying,
  type Kind,
  type NewIssue,
} from "./changes.js";
import {
  cycleIn,
  dayIn,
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
  memberIn,
  namesFor,
  PROJECT,
  projectIn,
  yardOf,
  type Project,
  type Yard,
} from "./yard.js";

/** A card has 30 lines, and the project itself takes up to ten. */
const MOST_FIRST_ISSUES = 20;
const MOST_ICON = 16;
const SEEN_WAIT_MS = 6_000;

/** Where a page of Issueyard is, after the address of its drive. */
export const pageAt = ({ workspace }: Yard, ...path: string[]) =>
  `#/${[workspace.slug, ...path].map(encodeURIComponent).join("/")}`;

function nameIn(value: unknown): string {
  const name = oneLine(value);
  if (!isSeen(name) || name.length > NAME_MAX)
    throw new Refusal(`A project needs a name of up to ${NAME_MAX} letters.`);
  return name;
}

function describedIn(value: unknown): string {
  const description = str(value);
  if (description.length > DESCRIPTION_MAX)
    throw new Refusal(
      `The description of a project has up to ${DESCRIPTION_MAX.toLocaleString("en")} letters.`,
    );
  return description;
}

function colorIn(value: unknown): string | null {
  const color = isGone(value) ? "" : str(value).toLowerCase();
  if (color && !isHexColor(color))
    throw new Refusal("A color is written like #6b7280.");
  return color || null;
}

function iconIn(value: unknown): string | null {
  const icon = isGone(value) ? "" : oneLine(value);
  if (icon.length > MOST_ICON)
    throw new Refusal(
      "The icon of a project is an emoji or a few letters here. A picture is chosen in its settings.",
    );
  return icon || null;
}

const iconSaid = (icon: string | null | undefined) =>
  icon && isImageIcon(icon) ? "a picture" : (icon ?? "none");

// ---- Keys ----

/**
 * One sentence for whatever is wrong with a key. That it is another project's
 * isn't said: it could be a restricted one, which nobody here is told of.
 */
const noSuchKey = (key: string) =>
  new Refusal(
    `The key ${key.slice(0, 20)} can't be used for a new project. A key has 1 to 10 capital letters and digits and starts with a letter; some are in use or kept for Issueyard's own pages. Choose another one.`,
  );

const isFree = async ({ workspace }: Yard, key: string) =>
  isProjectKey(key) && !(await keyHolder(workspace.id, key));

/** Keys that go with a name; the first is the one that the app proposes. */
export function keysFor(name: string): string[] {
  const words = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .map((word) => word.replace(/^[^A-Z]+/, ""))
    .filter(Boolean);
  if (words.length === 0) return [];
  const [first] = words;
  const initials = words.map((word) => word[0]).join("");
  const base = (initials.length >= 2 ? initials : first).slice(0, 4);
  return [
    ...new Set([
      base,
      ...[4, 3, 5, 6, 7, 8].map((letters) => first.slice(0, letters)),
      ...Array.from({ length: 98 }, (_, at) => `${base}${at + 2}`),
    ]),
  ];
}

async function keyFor(yard: Yard, name: string): Promise<string> {
  for (const key of keysFor(name)) if (await isFree(yard, key)) return key;
  throw new Refusal(
    "Say which key the project shall have, such as API: it stands before the number of each of its issues.",
  );
}

// ---- Labels ----

function labelNamesIn(value: unknown): string[] {
  const names = new Map<string, string>();
  for (const one of strings(value)) {
    const name = oneLine(one);
    if (!isSeen(name) || name.length > LABEL_NAME_MAX)
      throw new Refusal(
        `A label needs a name of up to ${LABEL_NAME_MAX} letters.`,
      );
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()];
}

const newLabels = (names: readonly string[], changeId: string) =>
  names.map((name) =>
    ProjectModel.actions.createLabel({
      id: idFrom(changeId, `label ${name.toLowerCase()}`),
      name,
      color: defaultLabelColor(name),
      groupId: null,
      description: null,
      at: new Date().toISOString(),
    }),
  );

// ---- A new project ----

const listed = (value: unknown) => (value ?? []) as Values[];

type NewProject = {
  key: string;
  name: string;
  description: string;
  icon: string | null;
  color: string | null;
  lead: string | null;
  labels: string[];
  /** As they were given: their statuses and labels are there once it is made. */
  issues: Values[];
};

/** The project as it will be, to work its first issues out. */
function asIfMade({ key, name, labels }: NewProject, yard: Yard): Project {
  const { statuses, features, automation } = projectDefaults(
    (status) => `new ${status}`,
  );
  return {
    ...ProjectModel.utils.createState().global,
    id: "new",
    driveId: yard.workspace.driveId,
    workspaceId: yard.workspace.id,
    key,
    name,
    statuses,
    features,
    automation,
    labels: labels.map((label) => ({
      id: `new ${label}`,
      name: label,
      color: defaultLabelColor(label),
      groupId: null,
      description: null,
    })),
    changedAt: "",
  } as Project;
}

/** The project once the reactor's lists have it with all of its labels. */
async function seen(ctx: BotContext, id: string, labels: number) {
  const until = Date.now() + SEEN_WAIT_MS;
  for (;;) {
    const yard = await yardOf(afresh(ctx));
    const project = yard.projects.find((one) => one.id === id);
    if (project && project.labels.length >= labels) return { yard, project };
    if (Date.now() > until || ctx.signal.aborted)
      throw new Refusal("Issueyard's lists don't have the project yet.");
    await pause(100);
  }
}

/** Under this id a workspace lists the project of a change, also for a repeat. */
const onceId = (changeId: string) => idFrom(changeId, "project");
const madeBefore = ({ workspace }: Yard, changeId: string | undefined) =>
  changeId === undefined
    ? undefined
    : workspace.projects.find(({ id }) => id === onceId(changeId))?.projectId;

async function make(
  ctx: Carrying,
  yard: Yard,
  { key, name, icon, color }: NewProject,
  at: string,
): Promise<string> {
  try {
    const { createProject } = (await ctx.change(
      "issueyard",
      `mutation IssueyardProject($input: CreateProjectInput!) {
        createProject(input: $input) { projectId }
      }`,
      {
        input: {
          workspaceId: yard.workspace.id,
          key,
          name,
          icon,
          color,
          once: { id: onceId(ctx.changeId), at, client: CLIENT_VERSION },
        },
      },
    )) as { createProject: { projectId: string } };
    return createProject.projectId;
  } catch (error) {
    // Taken since it was shown.
    if (error instanceof Error && error.message.includes("has this key"))
      throw noSuchKey(key);
    throw error;
  }
}

/** Why the rest of it wasn't done, if that is for people to know. */
const becauseOf = (error: unknown) =>
  error instanceof Refusal
    ? ` ${error.message.replace(/^Nothing was changed: \w/, (start) => start.at(-1)!.toUpperCase())}`
    : "";

async function makeProject(
  ctx: Carrying,
  yard: Yard,
  given: NewProject,
  at: string,
): Promise<Done> {
  const { key, name, description, lead, labels, issues } = given;
  if (description || lead || labels.length > 0 || issues.length > 0)
    await mayWriteHere(ctx);
  const id =
    madeBefore(yard, ctx.changeId) ?? (await make(ctx, yard, given, at));
  const title = `${key} ${name}`;
  const made = `Made the project ${title}.`;
  const half = (what: string, error: unknown) =>
    new Refusal(
      `Made the project ${title}, but ${what}.${becauseOf(error)} Look into Issueyard before you ask for the rest.`,
    );

  const more: Action[] = [
    ...(description || lead
      ? [
          ProjectModel.actions.setProjectDetails({
            ...(description ? { description } : {}),
            ...(lead ? { leadAddress: lead } : {}),
            at: new Date().toISOString(),
          }),
        ]
      : []),
    ...newLabels(labels, ctx.changeId),
  ];
  try {
    if (more.length > 0 && !(await wasSent(ctx, id, "begin", at)))
      await send(ctx, id, "begin", more);
  } catch (error) {
    throw half(
      `not all that belongs to it${issues.length > 0 ? ", and none of its issues" : ""}`,
      error,
    );
  }

  const links = [{ label: "Open the project", at: pageAt(yard, key) }];
  const document = { id, title };
  if (issues.length === 0) return { text: made, documents: [document], links };
  try {
    const now = await seen(ctx, id, labels.length);
    const all: NewIssue[] = [];
    for (const one of issues)
      all.push(await newIssueFrom(one, ctx, now.yard, now.project));
    const added = await addAll(ctx, now.yard, all, at);
    return {
      ...added,
      text: `${made} ${added.text}`,
      documents: [document, ...added.documents],
      ...(added.follow ? { follow: { ...added.follow, made } } : {}),
      links,
    };
  } catch (error) {
    throw half("not all of its issues", error);
  }
}

const FIRST_ISSUE = parameters(
  {
    title: text(),
    description: text(),
    status: text(),
    priority: { type: "string", enum: PRIORITIES },
    assignees: list("Names of members"),
    labels: list("Made with the project"),
    due_date: text(),
  },
  ["title"],
);

const addProject: Kind = {
  name: "issueyard_add_project",
  label: "Make a project",
  about: `A new project that everybody in the workspace sees, with up to ${MOST_FIRST_ISSUES} first issues. Takes an admin.`,
  description:
    "Makes a project; what shall go into it goes into issues here, on the same card. First see in issueyard_overview whether there is one for it. Only the name is needed: give the rest only if said.",
  parameters: parameters(
    {
      name: text(),
      key: text("Such as API; one is made from the name"),
      description: text("What it is about"),
      icon: text("An emoji"),
      color: text("Such as #6b7280"),
      lead: text("A member's name"),
      labels: list("Names of labels to start with"),
      issues: {
        type: "array",
        description: "As in issueyard_add_issue",
        items: FIRST_ISSUE,
      },
    },
    ["name"],
  ),
  // It can be archived, but not taken back, and its key stays taken.
  careful: true,
  least: "ADMIN",
  where: "Settings, Projects",
  follow: numbersCame,
  work: async (args, ctx, yard) => {
    const name = nameIn(args.name);
    const own = madeBefore(yard, ctx.changeId);
    const same = yard.projects.find(
      (one) => one.id !== own && sameName(one.name, name),
    );
    if (same)
      throw new Refusal(
        `There is a project “${same.name}” already: ${same.key}${same.archivedAt ? ", which is archived" : ""}.`,
      );
    const said = str(args.key).toUpperCase();
    // Carried out, the key is this project's own by then, or Issueyard says no.
    if (said && !ctx.changeId && !(await isFree(yard, said)))
      throw noSuchKey(said);
    const key = said || (await keyFor(yard, name));

    const issues = listed(args.issues);
    if (issues.length > MOST_FIRST_ISSUES)
      throw new Refusal(
        `A project can start with up to ${MOST_FIRST_ISSUES} issues here. Add the others once it is there.`,
      );
    const lead =
      str(args.lead) && !isGone(args.lead)
        ? (await memberIn(ctx, yard, str(args.lead))).address
        : null;
    const given: NewProject = {
      key,
      name,
      description: describedIn(args.description),
      icon: iconIn(args.icon),
      color: colorIn(args.color),
      lead,
      labels: labelNamesIn([
        ...strings(args.labels),
        ...issues.flatMap(({ labels }) => strings(labels)),
      ]),
      issues,
    };
    const project = asIfMade(given, yard);
    const first: NewIssue[] = [];
    for (const one of issues)
      first.push(await newIssueFrom(one, ctx, yard, project));
    const called = await namesFor(ctx, yard);
    const some = (label: string, after: string | null): CardLine[] =>
      after ? [{ label, after }] : [];
    const count =
      first.length > 0
        ? ` with ${first.length === 1 ? "an issue" : `${first.length} issues`}`
        : "";
    return {
      title: cardTitle("Make the project ", name, ` (${key})${count}`),
      lines: [
        { label: "Project", after: name },
        { label: "Key", after: `${key}, so its issues are ${key}-1, ${key}-2` },
        ...pieces("Description", given.description),
        ...some("Icon", given.icon),
        ...some("Color", given.color),
        ...some("Lead", lead && called(lead)),
        ...some("Labels", given.labels.join(", ")),
        {
          label: "Statuses",
          after: project.statuses.map((status) => status.name).join(", "),
        },
        { label: "Who sees it", after: "Everybody in the workspace" },
        ...linesOf(first, called),
      ],
      on: null,
      from: [given.labels, lead, first.map(basisOf)],
      chosen: { key },
      carryOut: (change, at) => makeProject(change, yard, given, at),
    };
  },
};

// ---- Changing one ----

const FEATURES = {
  cycles: "cycles",
  initiatives: "initiatives",
  estimates: "estimates",
  sub_issues: "subIssues",
} as const;
type Feature = keyof typeof FEATURES;

const CATEGORIES = ["backlog", "unstarted", "started", "completed", "canceled"];

const featuresIn = (value: unknown): Feature[] =>
  strings(value).map((name) => {
    if (!Object.hasOwn(FEATURES, name))
      throw new Refusal(
        `What can be turned on and off is: ${Object.keys(FEATURES).join(", ")}.`,
      );
    return name as Feature;
  });

const projectPages = (yard: Yard, { key }: Project) => [
  { label: "Open the project", at: pageAt(yard, key) },
];

/** The project that is changed, which is open and not archived. */
function projectOf(yard: Yard, ref: unknown): Project {
  if (!str(ref))
    throw new Refusal(
      `Say which project: ${yard.projects.map(({ key }) => key).join(", ")}.`,
    );
  const project = projectIn(yard, str(ref));
  notArchived(project);
  return project;
}

const updateProject: Kind = {
  name: "issueyard_update_project",
  label: "Change a project",
  about:
    "Its name, description, icon, color, lead, labels and statuses, and whether it has cycles or initiatives. Takes an admin.",
  description:
    "Changes a project, or adds labels and statuses to it. Give only what changes. Its key, taking labels or statuses away and archiving are for people.",
  parameters: parameters(
    {
      project: WHICH_PROJECT,
      name: text(),
      description: text("Takes the place of the old one"),
      icon: text("An emoji, or none"),
      color: text("Such as #6b7280"),
      lead: text("A member's name, or none"),
      add_labels: list("New ones"),
      add_statuses: {
        type: "array",
        items: parameters(
          { name: text(), category: { type: "string", enum: CATEGORIES } },
          ["name", "category"],
        ),
      },
      rename: {
        type: "array",
        items: parameters(
          {
            what: { type: "string", enum: ["label", "status"] },
            from: text(),
            to: text(),
          },
          ["what", "from", "to"],
        ),
      },
      turn_on: {
        type: "array",
        items: { type: "string", enum: Object.keys(FEATURES) },
      },
      turn_off: {
        type: "array",
        items: { type: "string", enum: Object.keys(FEATURES) },
      },
    },
    ["project"],
  ),
  careful: false,
  least: "ADMIN",
  where: "the project, Settings",
  work: async (args, ctx, yard) => {
    const { actions } = ProjectModel;
    const project = projectOf(yard, args.project);
    const called = await namesFor(ctx, yard);
    const lines: CardLine[] = [];
    const makers: ((changeId: string, at: string) => Action)[] = [];

    const details: Parameters<typeof actions.setProjectDetails>[0] = {
      at: "",
    };
    const name = str(args.name) ? nameIn(args.name) : project.name;
    if (name !== project.name) {
      if (
        yard.projects.some((one) => one !== project && sameName(one.name, name))
      )
        throw new Refusal(`There is a project “${name}” already.`);
      details.name = name;
      lines.push({ label: "Name", before: project.name, after: name });
    }
    const description = describedIn(args.description);
    const was = project.description ?? "";
    if (description && description !== was) {
      details.description = description;
      lines.push({
        label: "Description",
        before: was || "none",
        after: description,
      });
    }
    const icon = iconIn(args.icon);
    if (str(args.icon) && icon !== (project.icon ?? null)) {
      details.icon = icon;
      lines.push({
        label: "Icon",
        before: iconSaid(project.icon),
        after: iconSaid(icon),
      });
    }
    const color = colorIn(args.color);
    if (color && color !== project.color) {
      details.color = color;
      lines.push({
        label: "Color",
        before: project.color ?? "none",
        after: color,
      });
    }
    if (str(args.lead)) {
      const lead = isGone(args.lead)
        ? null
        : (await memberIn(ctx, yard, str(args.lead))).address;
      const had = project.leadAddress ?? null;
      if (lead !== had) {
        details.leadAddress = lead;
        lines.push({
          label: "Lead",
          before: had ? called(had) : "none",
          after: lead ? called(lead) : "none",
        });
      }
    }
    if (lines.length > 0)
      makers.push((_, at) => actions.setProjectDetails({ ...details, at }));

    // Names as they will be, so that two in one call can't be the same.
    const labels = new Map(project.labels.map((one) => [one.id, one.name]));
    const statuses = new Map(project.statuses.map((one) => [one.id, one.name]));
    const freeIn = (names: Map<string, string>, name: string, what: string) => {
      const most = what === "label" ? LABEL_NAME_MAX : STATUS_NAME_MAX;
      if (!isSeen(name) || name.length > most)
        throw new Refusal(`A ${what} needs a name of up to ${most} letters.`);
      if ([...names.values()].some((one) => sameName(one, name)))
        throw new Refusal(`${project.key} has a ${what} “${name}” already.`);
    };
    const renamed = new Set<string>();
    for (const one of listed(args.rename)) {
      const from = oneLine(one.from);
      const to = oneLine(one.to);
      const which = `${str(one.what)} ${from.toLowerCase()}`;
      if (renamed.has(which))
        throw new Refusal(
          `“${from.slice(0, 80)}” can be renamed only once at a time.`,
        );
      renamed.add(which);
      if (one.what === "status") {
        const status = project.statuses.find((it) => sameName(it.name, from));
        if (!status) {
          statusIn(project, from);
          throw new Refusal(`Name the status of ${project.key} in full.`);
        }
        statuses.delete(status.id);
        freeIn(statuses, to, "status");
        statuses.set(status.id, to);
        lines.push({ label: "Status", before: status.name, after: to });
        makers.push((_, at) =>
          actions.updateStatus({ id: status.id, name: to, at }),
        );
        continue;
      }
      const label = project.labels.find((it) => sameName(it.name, from));
      if (!label)
        throw new Refusal(
          `There is no label “${from.slice(0, 80)}” in ${project.key}. There are: ${project.labels.map((it) => it.name).join(", ") || "none"}.`,
        );
      // There a label is known by its name, and the bot writes nothing there.
      if (project.repositories.some(({ syncMode }) => syncMode === "TWO_WAY"))
        throw new Refusal(
          `The labels of ${project.key} are synced with GitHub, so they are renamed in Issueyard: open ${project.key}, Settings, Labels.`,
        );
      labels.delete(label.id);
      freeIn(labels, to, "label");
      labels.set(label.id, to);
      lines.push({ label: "Label", before: label.name, after: to });
      makers.push((_, at) => actions.updateLabel({ ...label, name: to, at }));
    }
    const newLabels = labelNamesIn(strings(args.add_labels));
    newLabels.forEach((label, nth) => {
      freeIn(labels, label, "label");
      labels.set(`new ${nth}`, label);
      makers.push((changeId, at) =>
        actions.createLabel({
          id: idFrom(changeId, `label ${nth}`),
          name: label,
          color: defaultLabelColor(label),
          at,
        }),
      );
    });
    if (newLabels.length > 0)
      lines.push({ label: "New labels", after: newLabels.join(", ") });
    listed(args.add_statuses).forEach((one, nth) => {
      const status = oneLine(one.name);
      const category = str(one.category).toLowerCase();
      if (!CATEGORIES.includes(category))
        throw new Refusal(
          `Say what kind of status “${status.slice(0, 80)}” is: ${CATEGORIES.join(", ")}.`,
        );
      freeIn(statuses, status, "status");
      statuses.set(`new ${nth}`, status);
      const kind = category.toUpperCase() as "STARTED";
      const color =
        project.statuses.find((it) => it.category === kind)?.color ?? "#6b7280";
      lines.push({ label: "New status", after: `${status} (${category})` });
      makers.push((changeId, at) =>
        actions.addStatus({
          id: idFrom(changeId, `status ${nth}`),
          name: status,
          category: kind,
          color,
          at,
        }),
      );
    });

    const on = featuresIn(args.turn_on);
    const off = featuresIn(args.turn_off);
    if (on.some((one) => off.includes(one)))
      throw new Refusal("Something can't be turned on and off at once.");
    const turned = (some: Feature[], to: boolean) =>
      some.filter((one) => project.features[FEATURES[one]] !== to);
    const [turnedOn, turnedOff] = [turned(on, true), turned(off, false)];
    if (turnedOn.length + turnedOff.length > 0) {
      const said = (some: Feature[]) => some.join(", ").replace("_", "-");
      if (turnedOn.length > 0)
        lines.push({ label: "Turned on", after: said(turnedOn) });
      if (turnedOff.length > 0)
        lines.push({ label: "Turned off", after: said(turnedOff) });
      const { cycles, initiatives, estimates, subIssues } = project.features;
      const features = {
        ...{ cycles, initiatives, estimates, subIssues },
        ...Object.fromEntries(turnedOn.map((one) => [FEATURES[one], true])),
        ...Object.fromEntries(turnedOff.map((one) => [FEATURES[one], false])),
      };
      makers.push((_, at) => actions.setFeatures({ features, at }));
    }

    if (makers.length === 0)
      throw new Refusal(
        `${project.key} is like that already, so there is nothing to change.`,
      );
    return {
      title: cardTitle(`Change the project ${project.key} `, project.name),
      lines: [
        { label: "Project", after: `${project.key} ${project.name}` },
        ...lines,
      ],
      on: project,
      from: [details, project.features, project.labels, project.statuses],
      carryOut: async (change) => {
        const at = new Date().toISOString();
        await send(
          change,
          project.id,
          "change",
          makers.map((make) => make(change.changeId, at)),
        );
        return {
          text: `Changed the project ${project.key} ${name}.`,
          documents: [{ id: project.id, title: `${project.key} ${name}` }],
          links: projectPages(yard, project),
        };
      },
    };
  },
};

// ---- Cycles ----

const MOST_CYCLE_NAME = 80;
const MOST_GOAL = 500;

type CycleRecord = Project["cycles"][number];
const datesOf = ({ startDate, endDate, completedAt }: CycleRecord) => ({
  startDate: startDate ?? "",
  endDate: endDate ?? "",
  completedAt: completedAt ?? null,
});

const saveCycle: Kind = {
  name: "issueyard_cycle",
  label: "Make or change a cycle",
  about:
    "A stretch of time that a project plans its issues for: its name, goal and dates.",
  description:
    "Makes a cycle in a project, or changes the one named in cycle. See issueyard_project for those that are there; they can't overlap. issueyard_update_issue puts an issue into one. Finishing and deleting are for people.",
  parameters: parameters(
    {
      project: WHICH_PROJECT,
      cycle: text("Its name, or active, to change it"),
      name: text(),
      goal: text(),
      start_date: text("YYYY-MM-DD"),
      end_date: text("YYYY-MM-DD, its last day"),
    },
    ["project"],
  ),
  careful: false,
  least: "MEMBER",
  types: [PROJECT],
  work: async (args, ctx, yard) => {
    const { actions } = ProjectModel;
    const project = projectOf(yard, args.project);
    if (!project.features.cycles)
      throw new Refusal(
        `${project.key} has cycles turned off. An admin turns them on: with issueyard_update_project, or in Issueyard under ${project.key}, Settings, Features.`,
      );
    const found = str(args.cycle)
      ? cycleIn(project, str(args.cycle))
      : undefined;
    const one = project.cycles.find(({ id }) => id === found?.id);
    const name = str(args.name) || !one ? oneLine(args.name) : one.name;
    if (!isSeen(name) || name.length > MOST_CYCLE_NAME)
      throw new Refusal(
        `A cycle needs a name of up to ${MOST_CYCLE_NAME} letters.`,
      );
    if (
      project.cycles.some(
        (it) => it.id !== one?.id && sameName(it.name, name) && !it.completedAt,
      )
    )
      throw new Refusal(`${project.key} has a cycle “${name}” already.`);
    const goal = str(args.goal) || one?.goal || "";
    if (goal.length > MOST_GOAL)
      throw new Refusal(`The goal of a cycle has up to ${MOST_GOAL} letters.`);
    const startDate = dayIn(args.start_date, "start_date") ?? one?.startDate;
    const endDate = dayIn(args.end_date, "end_date") ?? one?.endDate;
    if (!startDate || !endDate)
      throw new Refusal("Say when the cycle starts and what its last day is.");
    if (endDate < startDate)
      throw new Refusal("A cycle can't end before it starts.");
    const today = new Date().toISOString().slice(0, 10);
    const dates = {
      startDate,
      endDate,
      completedAt: one?.completedAt ?? null,
    };
    if (one && cycleState(datesOf(one), today) === "ACTIVE") {
      if (startDate !== one.startDate)
        throw new Refusal(`“${one.name}” has started, so its start stays.`);
      if (endDate !== one.endDate && endDate < today)
        throw new Refusal(
          `“${one.name}” can't end in the past. Somebody finishes it in Issueyard, on its page.`,
        );
    }
    const other = project.cycles.find(
      (it) => it.id !== one?.id && overlaps(dates, datesOf(it)),
    );
    if (other)
      throw new Refusal(
        `That overlaps with “${other.name}”, ${other.startDate} to ${other.endDate}.`,
      );
    const lines: CardLine[] = [];
    const line = (label: string, before: string | undefined, after: string) => {
      if (one ? before !== after : after)
        lines.push({
          label,
          ...(one ? { before: before || "none" } : {}),
          after,
        });
    };
    line("Name", one?.name, name);
    line("Goal", one?.goal ?? "", goal);
    line("Start", one?.startDate ?? "", startDate);
    line("Last day", one?.endDate ?? "", endDate);
    if (lines.length === 0)
      throw new Refusal(
        `“${name}” is like that already, so there is nothing to change.`,
      );
    return {
      title: one
        ? cardTitle("Change the cycle ", one.name, ` of ${project.key}`)
        : cardTitle("Make the cycle ", name, ` in ${project.key}`),
      lines: [
        { label: "Project", after: `${project.key} ${project.name}` },
        ...(one ? [{ label: "Cycle", after: one.name }] : []),
        ...lines,
      ],
      on: project,
      from: project.cycles,
      carryOut: async (change) => {
        const id = one?.id ?? idFrom(change.changeId, "cycle");
        const fields = {
          id,
          name,
          goal: goal || null,
          startDate,
          endDate,
          at: new Date().toISOString(),
        };
        await send(change, project.id, "change", [
          one ? actions.updateCycle(fields) : actions.addCycle(fields),
        ]);
        return {
          text: `${one ? "Changed" : "Made"} the cycle ${name} of ${project.key}, ${startDate} to ${endDate}.`,
          documents: [
            { id: project.id, title: `${project.key} ${project.name}` },
          ],
          links: [
            {
              label: "Open the cycle",
              at: pageAt(yard, project.key, "cycles", id),
            },
          ],
        };
      },
    };
  },
};

export const PROJECT_KINDS: Kind[] = [addProject, updateProject, saveCycle];
