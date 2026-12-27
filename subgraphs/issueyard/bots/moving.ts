/**
 * Moving an issue to another project, as the app does it: with all its
 * sub-issues, its status and labels by their names, and its cycle left behind.
 * The old key keeps leading to it.
 */
import { Issue as IssueModel } from "../../../document-models/issue/index.js";
import { mapped } from "../../../processors/agent-gateway/index.js";
import { Refusal, type Done } from "./agreement.js";
import {
  cardTitle,
  changeable,
  named,
  numbered,
  send,
  wasSent,
  WHICH_ISSUE,
  WHICH_PROJECT,
  type Carrying,
  type Kind,
} from "./changes.js";
import { parameters, statusIn, str, text } from "./tools.js";
import {
  idsBelow,
  issueById,
  projectIn,
  statusOf,
  type Issue,
  type Project,
  type Yard,
} from "./yard.js";

const MOST_MOVED = 25;

function moving(issue: Issue, to: Project, status?: string) {
  const { statusId, labelIds, dropped } = mapped(issue, issue.project, to);
  const next = status ? statusIn(to, status) : undefined;
  return {
    statusId: next?.id ?? statusId,
    labelIds,
    dropped,
  };
}

/** What lies under it, each after its parent. */
async function under(
  ctx: Carrying | Parameters<Kind["work"]>[1],
  yard: Yard,
  issue: Issue,
) {
  const ids = (await idsBelow(ctx, yard, issue)).flat();
  if (ids.length >= MOST_MOVED)
    throw new Refusal(
      `${issue.key} has more than ${MOST_MOVED - 1} issues under it, which is too much for one card. Somebody moves it in Issueyard, in the menu of the issue.`,
    );
  const found = await Promise.all(ids.map((id) => issueById(ctx, yard, id)));
  if (found.includes(undefined))
    throw new Refusal(
      `Something under ${issue.key} can't be read by a bot, so it has to be moved in Issueyard, in the menu of the issue.`,
    );
  return found as Issue[];
}

const isTracked = ({ state }: Issue) => state.github?.tracking === "TRACKED";

async function moveUnder(
  change: Carrying,
  yard: Yard,
  issue: Issue,
  to: Project,
  all: readonly Issue[],
): Promise<Done> {
  try {
    for (const one of all) {
      // What a stop left; the rest is there already.
      if (one.state.projectId === to.id) continue;
      const { statusId, labelIds } = moving(one, to);
      await send(change, one.id, `move ${one.id}`, [
        IssueModel.actions.moveToProject({
          projectId: to.id,
          statusId,
          labelIds,
          parentId: one.state.parentId,
          at: new Date().toISOString(),
        }),
      ]);
    }
  } catch (error) {
    throw new Refusal(
      `Moved ${issue.key} to ${to.key}, but not everything that lies under it. ${error instanceof Refusal ? `${error.message} ` : ""}Look into Issueyard before you ask for the rest.`,
    );
  }
  const [now = issue] = await numbered(change, yard, [issue.id]);
  const count =
    all.length > 0
      ? `, with ${all.length === 1 ? "the issue" : `the ${all.length} issues`} under it`
      : "";
  return {
    text: `Moved ${issue.key} to ${to.key} ${to.name}${count}.${now.state.number == null ? " Its new number comes in a moment." : ` It is ${now.key} now.`}`,
    documents: [named(now)],
  };
}

const moveIssue: Kind = {
  name: "issueyard_move_issue",
  label: "Move an issue to another project",
  about:
    "With all that lies under it. It gets a new number; the old one still leads to it.",
  description:
    "Moves an issue, with its sub-issues, to another project. Don't add a copy instead. Its status and labels go by their names; give a status only if one was said.",
  parameters: parameters(
    {
      issue: WHICH_ISSUE,
      project: WHICH_PROJECT,
      status: text("A status of the new project"),
    },
    ["issue", "project"],
  ),
  careful: false,
  least: "MEMBER",
  work: async (args, ctx, yard) => {
    const issue = await changeable(ctx, yard, args.issue);
    const to = projectIn(yard, str(args.project));
    const { key, project: from, state } = issue;
    if (to.archivedAt) throw new Refusal(`The project ${to.key} is archived.`);
    if (to.id === from.id) throw new Refusal(`${key} is in ${to.key} already.`);
    const all = await under(ctx, yard, issue);
    const tracked = [issue, ...all].filter(isTracked);
    if (tracked.length > 0)
      throw new Refusal(
        `${tracked.map((one) => one.key).join(", ")} ${tracked.length === 1 ? "is" : "are"} synced with GitHub, and such issues stay in the project of their repository. Somebody has to stop tracking first, in Issueyard.`,
      );
    const own = moving(issue, to, str(args.status) || undefined);
    const plans = all.map((one) => moving(one, to));
    const dropped = [...new Set([own, ...plans].flatMap((one) => one.dropped))];
    const cycles = [issue, ...all].filter((one) => one.state.cycleId);
    const parent = state.parentId
      ? await issueById(ctx, yard, state.parentId)
      : undefined;
    const statusName = to.statuses.find(({ id }) => id === own.statusId)?.name;
    return {
      title: cardTitle(`Move ${key} `, state.title, ` to ${to.key}`),
      lines: [
        { label: "Issue", after: `${key} ${state.title}` },
        {
          label: "Project",
          before: `${from.key} ${from.name}`,
          after: `${to.key} ${to.name}`,
        },
        {
          label: "Status",
          before: statusOf(issue)?.name ?? "none",
          after: statusName ?? "none",
        },
        ...(all.length > 0
          ? [
              {
                label: "Goes with it",
                after: all
                  .map((one) => `${one.key} ${one.state.title}`)
                  .join(", ")
                  .slice(0, 1_900),
              },
            ]
          : []),
        ...(state.parentId
          ? [
              {
                label: "Sub-issue of",
                before: parent?.key ?? "another issue",
                after: "none",
              },
            ]
          : []),
        ...(dropped.length > 0
          ? [
              {
                label: "Labels lost",
                after: `${dropped.join(", ")}: ${to.key} has none of that name`,
              },
            ]
          : []),
        ...(cycles.length > 0
          ? [
              {
                label: "Taken out of its cycle",
                after: cycles.map((one) => one.key).join(", "),
              },
            ]
          : []),
      ],
      on: issue,
      with: all,
      from: [to.id, own, plans],
      carryOut: async (change) => {
        await send(change, issue.id, "change", [
          IssueModel.actions.moveToProject({
            projectId: to.id,
            statusId: own.statusId,
            labelIds: own.labelIds,
            parentId: null,
            at: new Date().toISOString(),
          }),
        ]);
        return moveUnder(change, yard, issue, to, all);
      },
    };
  },
  again: async (args, change, yard) => {
    const to = projectIn(yard, str(args.project));
    // Under its old key it is found where it is now.
    const issue = await changeable(change, yard, args.issue);
    if (issue.project.id !== to.id)
      return { text: "That was done already.", documents: [named(issue)] };
    return moveUnder(change, yard, issue, to, await under(change, yard, issue));
  },
};

export const MOVING_KINDS: Kind[] = [moveIssue];
