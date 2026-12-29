/**
 * An issue's history in words. The app's timeline has its own; here each
 * entry is one short line. Texts are never taken from the operations, which
 * keep what was edited, deleted or redacted since.
 */
import {
  throughWebhook,
  webhookDoing,
} from "../../../document-models/shared/webhook-label.js";
import { signedForOfIssue } from "../../../processors/notifier/index.js";
import type { RosterOperation } from "../roster-sync.js";
import type { BotContext, Values } from "./agreement.js";
import {
  actorsFor,
  namesFor,
  operationsOf,
  type Issue,
  type Yard,
} from "./yard.js";

export type Event = { at: string; said: string };

const text = (value: unknown) => (typeof value === "string" ? value : "");

type Names = {
  person: (address: string | null) => string;
  issue: Issue;
};

const WORDS: Record<string, (input: Values, names: Names) => string> = {
  INIT_ISSUE: () => "added the issue",
  SET_TITLE: () => "changed the title",
  SET_DESCRIPTION: () => "changed the description",
  SET_STATUS: ({ statusId }, { issue }) =>
    `set the status to ${issue.project.statuses.find(({ id }) => id === statusId)?.name ?? "one that is gone"}`,
  SET_PRIORITY: ({ priority }) =>
    `set the priority to ${text(priority).toLowerCase()}`,
  SET_ESTIMATE: ({ estimate }) =>
    typeof estimate === "number"
      ? `set the estimate to ${estimate}`
      : "removed the estimate",
  SET_DATES: ({ startDate, dueDate }) =>
    `set the dates: start ${text(startDate) || "none"}, due ${text(dueDate) || "none"}`,
  SET_CYCLE: ({ cycleId }, { issue }) =>
    `set the cycle to ${issue.project.cycles.find(({ id }) => id === cycleId)?.name ?? "none"}`,
  SET_INITIATIVE: () => "changed the initiative",
  SET_PARENT: ({ parentId }) =>
    parentId ? "made it a sub-issue" : "took it out of its parent issue",
  ADD_ASSIGNEE: (input, names) => `assigned ${assignee(input, names)}`,
  REMOVE_ASSIGNEE: (input, names) => `unassigned ${assignee(input, names)}`,
  ADD_LABEL: (input, names) => `added the label ${label(input, names)}`,
  REMOVE_LABEL: (input, names) => `removed the label ${label(input, names)}`,
  ADD_RELATION: () => "related another issue",
  REMOVE_RELATION: () => "removed a relation",
  ADD_LINK: ({ kind }) =>
    kind === "PULL_REQUEST" ? "linked a pull request" : "added a link",
  REMOVE_LINK: () => "removed a link",
  ADD_COMMENT: () => "commented",
  IMPORT_REMOTE_COMMENT: () => "brought a comment over from GitHub",
  APPLY_REMOTE: () => "took over changes from GitHub",
  REGISTER_PLAN: () => "added a plan",
  UNREGISTER_PLAN: () => "removed a plan",
  ADD_ATTACHMENT: () => "added a file",
  REMOVE_ATTACHMENT: () => "removed a file",
  ARCHIVE: () => "archived the issue",
  RESTORE: () => "restored the issue",
  MOVE_TO_PROJECT: () => "moved the issue to another project",
};

const assignee = ({ address, githubLogin }: Values, { person }: Names) =>
  address ? person(text(address)) : `@${text(githubLogin)}`;
const label = ({ labelId }: Values, { issue }: Names) =>
  issue.project.labels.find(({ id }) => id === labelId)?.name ??
  "one that is gone";

export async function eventsOf(
  ctx: BotContext,
  yard: Yard,
  issue: Issue,
  since?: string,
): Promise<Event[]> {
  const [operations, actor, person, signedFor] = await Promise.all([
    operationsOf<RosterOperation & { action: { id: string } }>(
      ctx,
      issue.id,
      since,
    ),
    actorsFor(ctx, yard),
    namesFor(ctx, yard),
    signedForOfIssue(issue.id),
  ]);
  const behind = new Map(signedFor.map((one) => [one.actionId, one]));
  return operations.flatMap(
    ({ action, error, deniedReason, timestampUtcMs }) => {
      const words = WORDS[action.type] as (typeof WORDS)[string] | undefined;
      if (error || deniedReason || !words) return [];
      const input = (action.input ?? {}) as Values;
      const signer = action.context?.signer;
      const hook = webhookDoing(action.type, input, issue.state.comments);
      // What the Switchboard signed for somebody says for whom.
      const by = behind.get(action.id);
      const who =
        action.type === "INIT_ISSUE"
          ? actor(issue.state.createdBy)
          : by
            ? actor({ address: by.address, label: by.through })
            : actor({
                address: signer?.user?.address,
                appKey: signer?.app?.key,
                label:
                  hook === null ? text(input.actorLabel) : throughWebhook(hook),
              });
      const said = words(input, { person, issue });
      return [{ at: timestampUtcMs, said: `${who} ${said}` }];
    },
  );
}
