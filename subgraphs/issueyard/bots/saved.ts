/**
 * What a workspace keeps besides projects and issues: initiatives, saved
 * views and dashboards. Everybody in the workspace sees an initiative and a
 * dashboard; a view may be private, and then nothing is told of it. Neither
 * of one that is about a project a bot can't see.
 */
import type { GlobalStateOf } from "document-model";
import type { Dashboard } from "../../../document-models/dashboard/index.js";
import type { Initiative } from "../../../document-models/initiative/index.js";
import { parseJsonObject } from "../../../document-models/shared/rules.js";
import type { View } from "../../../document-models/view/index.js";
import { Refusal, type BotContext } from "./agreement.js";
import {
  documentOf,
  INITIATIVE,
  lyingHere,
  DASHBOARD,
  once,
  VIEW,
  type Project,
  type Yard,
} from "./yard.js";

type States = {
  [INITIATIVE]: GlobalStateOf<typeof Initiative>;
  [VIEW]: GlobalStateOf<typeof View>;
  [DASHBOARD]: GlobalStateOf<typeof Dashboard>;
};
export type SavedType = keyof States;
export type Saved<T extends SavedType> = {
  id: string;
  name: string;
  /** What it is about; undefined for the whole workspace. */
  project: Project | undefined;
  state: States[T];
};

export const CALLED = {
  [INITIATIVE]: "initiative",
  [VIEW]: "view",
  [DASHBOARD]: "dashboard",
} as const;

function savedFrom<T extends SavedType>(
  { projects }: Yard,
  type: T,
  id: string,
  state: States[T],
): Saved<T>[] {
  if (type === INITIATIVE) {
    const { title } = state as States[typeof INITIATIVE];
    return title ? [{ id, name: title, project: undefined, state }] : [];
  }
  const { name, scope } = state as States[typeof VIEW];
  if (!name || (state as Partial<States[typeof VIEW]>).private) return [];
  if (scope.kind === "WORKSPACE")
    return [{ id, name, project: undefined, state }];
  const project = projects.find((one) => one.id === scope.projectId);
  return project ? [{ id, name, project, state }] : [];
}

/** All of one kind that everybody in the workspace may see, by name. */
export const savedOf = <T extends SavedType>(
  ctx: BotContext,
  yard: Yard,
  type: T,
): Promise<Saved<T>[]> =>
  once(ctx, `saved:${type}`, async () => {
    // Of all drives: the search knows no list of one drive.
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const { findDocuments: page } = (await ctx.ask(
        null,
        `query IssueyardSaved($type: String!, $cursor: String) {
          findDocuments(search: { type: $type }, paging: { limit: 100, cursor: $cursor }) {
            items { id } hasNextPage cursor
          }
        }`,
        { type, cursor },
      )) as {
        findDocuments: {
          items: { id: string }[];
          hasNextPage: boolean;
          cursor: string | null;
        };
      };
      ids.push(...page.items.map(({ id }) => id));
      cursor = page.hasNextPage ? page.cursor : null;
    } while (cursor);
    const here = await lyingHere(ctx, ids);
    const found = await Promise.all(
      ids
        .filter((id) => here.has(id))
        .map(async (id) => {
          const document = await documentOf(ctx, id);
          return document?.documentType === type
            ? savedFrom(yard, type, id, document.state.global as States[T])
            : [];
        }),
    );
    return found.flat().sort((a, b) => a.name.localeCompare(b.name));
  });

const placeOf = ({ project }: { project: Project | undefined }) =>
  project ? ` (${project.key})` : "";

/** One of a kind by its name or its id. */
export async function savedIn<T extends SavedType>(
  ctx: BotContext,
  yard: Yard,
  type: T,
  ref: string,
): Promise<Saved<T>> {
  const all = await savedOf(ctx, yard, type);
  const text = ref.trim();
  const lower = text.toLowerCase();
  const byId = all.find(({ id }) => id === text);
  if (byId) return byId;
  const found = all.filter(({ name }) => name.toLowerCase() === lower);
  if (found.length === 1) return found[0];
  const said = (some: readonly Saved<T>[]) =>
    some
      .slice(0, 30)
      .map((one) => `${one.name}${placeOf(one)}`)
      .join(", ") || "none";
  throw new Refusal(
    found.length > 1
      ? `More than one ${CALLED[type]} is called “${text}”: ${said(found)}. Say it by its id.`
      : `There is no ${CALLED[type]} “${text.slice(0, 80)}” that a bot can see. There are: ${said(all)}.`,
  );
}

export const savedLine = (one: Saved<SavedType>) =>
  `${one.name} (${one.id})${one.project ? ` | ${one.project.key}` : ""}`;

// ---- Filters in words ----

export type Condition = { field: string; op: string; values: unknown[] };
export type Filters = {
  version: 1;
  match: "all" | "any";
  conditions: (Condition & { id: string })[];
};

export const filtersOf = (conditions: readonly Condition[]): Filters => ({
  version: 1,
  match: "all",
  conditions: conditions.map((one, at) => ({ ...one, id: `c${at}` })),
});

const WORDS: Record<string, string> = {
  statusCategory: "status",
  labels: "label",
  dueDate: "due",
};
const OPS: Record<string, string> = {
  is: "",
  is_not: "not ",
  before: "before ",
  after: "after ",
};

/** What a filter keeps in, for people. What isn't known here is only hinted at. */
export function filtersSaid(
  stored: unknown,
  project: Project | undefined,
  name: (address: string) => string,
): string {
  const given =
    typeof stored === "string" ? (parseJsonObject(stored) ?? {}) : stored;
  const { conditions, match } = (given ?? {}) as Partial<Filters>;
  if (!Array.isArray(conditions) || conditions.length === 0)
    return "all issues";
  const valueOf = (field: string, value: unknown): string | undefined => {
    if (value === null) return "none";
    if (typeof value === "boolean") return value ? "yes" : "no";
    if (typeof value !== "string") return undefined;
    switch (field) {
      case "statusCategory":
      case "priority":
        return value.toLowerCase();
      case "status":
        return (
          project?.statuses.find(({ id }) => id === value)?.name ??
          (value.includes(":") ? value.split(":")[1] : undefined)
        );
      case "labels":
        return (
          project?.labels.find(({ id }) => id === value)?.name ??
          (value.startsWith("name:") ? value.slice(5) : undefined)
        );
      case "assignee":
        return value === "me"
          ? "whoever looks"
          : value.startsWith("0x")
            ? name(value)
            : undefined;
      case "dueDate":
        return value;
      default:
        return undefined;
    }
  };
  let isWhole = true;
  const said = conditions.flatMap((one: Partial<Condition> | null) => {
    const { field = "", op = "", values } = one ?? {};
    const known = (Array.isArray(values) ? values : []).map((value) =>
      valueOf(field, value),
    );
    if (
      !Object.hasOwn(OPS, op) ||
      known.length === 0 ||
      known.includes(undefined)
    ) {
      isWhole = false;
      return [];
    }
    return [`${WORDS[field] ?? field} ${OPS[op]}${known.join(" or ")}`];
  });
  return [
    said.join(match === "any" ? " or " : ", "),
    ...(isWhole ? [] : ["and what only Issueyard shows"]),
  ]
    .filter(Boolean)
    .join(", ");
}

// ---- What is on a dashboard ----

/** By type: what it is called here, and its size as the app adds it. */
export const WIDGETS: Record<string, { called: string; w: number; h: number }> =
  {
    issue_count: { called: "How many issues", w: 3, h: 2 },
    breakdown: { called: "Issues by group", w: 6, h: 5 },
    throughput: { called: "Added and done over time", w: 6, h: 5 },
    pulse: { called: "How much happens", w: 12, h: 5 },
    recent_issues: { called: "Recent issues", w: 6, h: 6 },
    activity_feed: { called: "What happened last", w: 6, h: 6 },
    burnup: { called: "Burn-up", w: 6, h: 6 },
    initiative_progress: { called: "How far initiatives are", w: 6, h: 6 },
    github_sync_health: { called: "Sync with GitHub", w: 6, h: 5 },
  };

export type Widget = States[typeof DASHBOARD]["widgets"][number];

export const widgetName = ({
  type,
  title,
}: Pick<Widget, "type"> & { title?: string | null }) =>
  title || (WIDGETS[type]?.called ?? "Something newer");

export function widgetSaid(
  widget: Widget,
  project: Project | undefined,
  name: (address: string) => string,
): string {
  const { filters, by } = parseJsonObject(widget.config) ?? {};
  const known = WIDGETS[widget.type]?.called;
  return [
    widgetName(widget),
    ...(widget.title && known ? [known.toLowerCase()] : []),
    ...(typeof by === "string" ? [`by ${by.toLowerCase()}`] : []),
    ...(filters ? [filtersSaid(filters, project, name)] : []),
  ].join(": ");
}
