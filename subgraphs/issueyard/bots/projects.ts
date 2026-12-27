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
  linesOf,
  mayWriteHere,
  newIssueFrom,
  notArchived,
  numbersCame,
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

export const oneLine = (value: unknown) =>
  str(value)
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();

function nameIn(value: unknown): string {
  const name = oneLine(value);
  if (name.length < 1 || name.length > NAME_MAX)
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
  const color = str(value).toLowerCase();
  if (color && !isHexColor(color))
    throw new Refusal("A color is written like #6b7280.");
  return color || null;
}

function iconIn(value: unknown): string | null {
  const icon = oneLine(value);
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
    if (name.length > LABEL_NAME_MAX)
      throw new Refusal(`A label has up to ${LABEL_NAME_MAX} letters.`);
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
      ...(added.follow
        ? { follow: { ...(added.follow as object), made } }
        : {}),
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

    const issues = Array.isArray(args.issues) ? (args.issues as Values[]) : [];
    if (issues.length > MOST_FIRST_ISSUES)
      throw new Refusal(
        `A project can start with up to ${MOST_FIRST_ISSUES} issues here. Add the others once it is there.`,
      );
    const lead = str(args.lead)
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

export const PROJECT_KINDS: Kind[] = [addProject];
