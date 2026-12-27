/**
 * What an operation on an issue means to people: who did it, whether it is
 * news at all, whom it assigned, whether it moved the status, which comment
 * is new. The notifier (11) and the webhooks (11 "Webhooks") both go by this,
 * so an inbox and a chat never tell the same change differently.
 */
import type { OperationWithContext } from "document-model";
import { issueOperations } from "../../document-models/issue/policy.js";
import { planOperations } from "../../document-models/plan/policy.js";
import { projectOperations } from "../../document-models/project/policy.js";
import { webhookDoing } from "../../document-models/shared/webhook-label.js";
import { workspaceOperations } from "../../document-models/workspace/policy.js";
import {
  DOCUMENT_TYPES,
  actionType,
  applied,
  inputOf,
  operationTime,
  signedByBot,
  signerOf,
  type BotKeys,
} from "./operations.js";

const BOT_ONLY: Record<string, readonly string[]> = {
  [DOCUMENT_TYPES.issue]: issueOperations.bot,
  [DOCUMENT_TYPES.plan]: planOperations.bot,
  [DOCUMENT_TYPES.project]: projectOperations.bot,
  [DOCUMENT_TYPES.workspace]: workspaceOperations.bot,
};

/** The only bot-signed operations that are news (11 "Recipient rules"). */
const BOT_NEWS = new Set([
  "APPLY_REMOTE",
  "IMPORT_REMOTE_COMMENT",
  "APPLY_REMOTE_COMMENT_EDIT",
  "SET_STATUS",
  "SET_CONFLICT",
  "SET_SYNC_STATUS",
]);

/**
 * What the bot signs only when the bot of a chat does it for somebody
 * (subgraphs/issueyard/bots) or an incoming webhook does, so it is news.
 */
const FOR_SOMEBODY = new Set([
  "ADD_COMMENT",
  "ADD_ASSIGNEE",
  "SET_TITLE",
  "SET_DESCRIPTION",
  "SET_PRIORITY",
  "SET_DATES",
]);

/** An operation of the bot's that is only its housekeeping. */
export const isBotChore = (
  type: string,
  input: Record<string, unknown>,
  bot: boolean,
): boolean =>
  bot &&
  !BOT_NEWS.has(type) &&
  !FOR_SOMEBODY.has(type) &&
  !addedFor(type, input) &&
  webhookDoing(type, input, []) === null;

/**
 * For whom the bot of a chat added an issue, which only the bot can say, and
 * how ("through the bot Helper"). Not for an issue that came from GitHub.
 */
export function addedFor(
  type: string,
  input: Record<string, unknown>,
): { address: string; label: string | null } | null {
  if (type !== "INIT_ISSUE" || input.source !== "NATIVE") return null;
  const by = (input.createdBy ?? {}) as Record<string, unknown>;
  if (typeof by.address !== "string" || by.githubLogin) return null;
  return {
    address: by.address.toLowerCase(),
    label: typeof by.label === "string" ? by.label : null,
  };
}

/** Whether somebody else signed an operation that only the bot may make. */
export const isForged = (entry: OperationWithContext, bot: boolean): boolean =>
  !bot &&
  applied(entry) &&
  (BOT_ONLY[entry.context.documentType] ?? []).includes(actionType(entry));

type AgentKey = { appKey: string };
export type Operator<A extends AgentKey> =
  | { kind: "AGENT"; agent: A }
  | { kind: "BOT" }
  | { kind: "HUMAN"; address: string | null };

/** Who signed an operation: an agent of the workspace, its bot, or a person. */
export function operatorOf<A extends AgentKey>(
  entry: OperationWithContext,
  workspace: { agents: readonly A[]; bot: BotKeys },
): Operator<A> {
  const signer = signerOf(entry);
  const agent = workspace.agents.find((one) => one.appKey === signer.appKey);
  if (agent) return { kind: "AGENT", agent };
  if (signedByBot(signer, workspace.bot, operationTime(entry)))
    return { kind: "BOT" };
  return { kind: "HUMAN", address: signer.address };
}

/** The operation's own `at`, else its stored time. */
export function timeOf(entry: OperationWithContext): Date {
  const at = (inputOf<{ at?: string }>(entry) ?? {}).at;
  const parsed = at ? new Date(at) : undefined;
  return parsed && !Number.isNaN(parsed.getTime())
    ? parsed
    : operationTime(entry);
}

/** The member addresses an operation's input assigns, lower case. */
function assignedBy(type: string, input: Record<string, unknown>): string[] {
  const values: unknown =
    type === "ADD_ASSIGNEE"
      ? [input]
      : type === "APPLY_REMOTE"
        ? input.addAssignees
        : type === "INIT_ISSUE"
          ? input.assignees
          : undefined;
  if (!Array.isArray(values)) return [];
  return values.flatMap((value) => {
    const address = (value as { address?: unknown } | null)?.address;
    return typeof address === "string" && address !== ""
      ? [address.toLowerCase()]
      : [];
  });
}

/** The members among an issue's assignees, lower case. */
export function memberAssignees(
  assignees: readonly { address?: string | null }[],
  members: readonly { address: string }[],
): string[] {
  const addresses = new Set(members.map((member) => member.address));
  return assignees
    .map((assignee) => assignee.address?.toLowerCase())
    .filter(
      (address): address is string => !!address && addresses.has(address),
    );
}

/** Whom an operation assigned who wasn't assigned before, each once. */
export function newlyAssigned(
  type: string,
  input: Record<string, unknown>,
  now: readonly string[],
  before: readonly string[],
): string[] {
  const named = assignedBy(type, input).filter(
    (address) => now.includes(address) && !before.includes(address),
  );
  return [...new Set(named)];
}

/** Whether an operation moved the status; one that sets it counts when nothing is known of before. */
export const movedStatus = (
  type: string,
  now: string,
  before: string | undefined,
): boolean =>
  (type === "SET_STATUS" || type === "APPLY_REMOTE") &&
  (before === undefined ? type === "SET_STATUS" : before !== now);

/** The comment an operation wrote. */
export function newComment<C extends { id: string }>(
  type: string,
  input: Record<string, unknown>,
  comments: readonly C[],
): C | undefined {
  return type === "ADD_COMMENT" || type === "IMPORT_REMOTE_COMMENT"
    ? comments.find((comment) => comment.id === input.id)
    : undefined;
}

/** The member who is this person on GitHub. */
export const memberOfLogin = <M extends { githubLogin: string | null }>(
  login: string | null | undefined,
  members: readonly M[],
): M | undefined =>
  login
    ? members.find(
        (member) => member.githubLogin?.toLowerCase() === login.toLowerCase(),
      )
    : undefined;
