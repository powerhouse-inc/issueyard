/**
 * Gathers what happens to issues, for the webhooks of their workspace (11
 * "Webhooks"). It only writes tables: the courier makes messages of them and
 * sends, so nothing in Issueyard waits for another service. It never throws
 * out of `onOperations` (02 "Side effects").
 */
import { deletedDocumentId } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { webhookDoing } from "../../document-models/shared/webhook-label.js";
import {
  behind,
  deleterOf,
  signerOf,
  DOCUMENT_TYPES,
  actionType,
  applied,
  globalStateOf,
  inputOf,
  workspaceMoving,
  type Clock,
  isBotChore,
  isForged,
  memberAssignees,
  memberOfLogin,
  movedStatus,
  newComment,
  newlyAssigned,
  operationTime,
  operatorOf,
  signedByBot,
  signedFor,
  timeOf,
} from "../shared/index.js";
import type { Access, AgentInfo, WorkspaceAccess } from "../notifier/index.js";
import { doerKey, isNothing, type Changes, type Doer } from "./changes.js";
import { OLD_MS } from "./config.js";
import { mayTellOf } from "./incoming-store.js";
import { kindOf, logWebhooks } from "./log.js";
import { gather, type Db } from "./store.js";

type IssueState = {
  projectId: string;
  number?: number | null;
  title: string;
  statusId: string;
  priority: string;
  dueDate?: string | null;
  createdAt?: string | null;
  createdBy?: { githubLogin?: string | null } | null;
  assignees: { address?: string | null }[];
  comments: {
    id: string;
    internal?: boolean;
    author?: { label?: string | null } | null;
    createdAt?: string | null;
    github?: { authorLogin?: string | null } | null;
  }[];
};

export class WebhookEngine {
  private readonly db: Db;
  private readonly access: Access;
  private readonly clock: Clock;
  private readonly hostKey: () => string | undefined;
  /** Told when gathered changes will be due. */
  onGathered: (due: number) => void = () => undefined;

  constructor(
    db: Db,
    access: Access,
    clock: Clock,
    hostKey: () => string | undefined,
  ) {
    this.db = db;
    this.access = access;
    this.clock = clock;
    this.hostKey = hostKey;
  }

  /** Handles each, and returns those that failed. */
  async onOperations(
    operations: OperationWithContext[],
  ): Promise<OperationWithContext[]> {
    const failed: OperationWithContext[] = [];
    for (const entry of operations) {
      try {
        await this.handle(entry);
      } catch (error) {
        failed.push(entry);
        logWebhooks(
          "gather_failed",
          { documentId: entry.context.documentId, error: kindOf(error) },
          "warn",
        );
      }
    }
    return failed;
  }

  private async handle(entry: OperationWithContext): Promise<void> {
    if (entry.context.documentType !== DOCUMENT_TYPES.issue) return;
    const deleted = deletedDocumentId(entry);
    if (deleted !== undefined) return this.deleted(deleted, entry);
    if (entry.context.scope === "global" && applied(entry))
      return this.issue(entry);
  }

  /** The workspace, only when this Switchboard owns it (Q27). */
  async owned(workspaceId: string | undefined) {
    if (!workspaceId || workspaceMoving(workspaceId)) return undefined;
    const workspace = await this.access.workspace(workspaceId);
    return workspace && workspace.bot.current === this.hostKey()
      ? workspace
      : undefined;
  }

  /** Whether anybody would hear of it. */
  private async isWatched(trx: Db, workspaceId: string): Promise<boolean> {
    const row = await trx
      .selectFrom("webhooks")
      .select("id")
      .where("workspace_id", "=", workspaceId)
      .where("paused", "=", false)
      .limit(1)
      .executeTakeFirst();
    return row !== undefined;
  }

  private async issue(entry: OperationWithContext): Promise<void> {
    const state = globalStateOf<IssueState>(entry);
    if (!state?.projectId) return;
    const issueId = entry.context.documentId;
    const project = await this.access.project(state.projectId);
    const workspace = await this.owned(project?.workspaceId);
    if (!project || !workspace) return;
    const operator = operatorOf(entry, workspace);
    if (isForged(entry, operator.kind === "BOT")) return;

    const type = actionType(entry);
    const input = inputOf<Record<string, unknown>>(entry) ?? {};
    const assignees = memberAssignees(state.assignees, workspace.members);
    const doer = this.doerOf(entry, type, input, state, operator, workspace);
    const isNews = this.isNews(entry, type, state, operator.kind === "BOT");
    const now = this.clock.nowMs();

    const due = await this.db.transaction().execute(async (trx) => {
      const seen = {
        project_id: state.projectId,
        number: state.number ?? null,
        title: state.title,
        status_id: state.statusId,
        assignees: JSON.stringify(assignees),
        priority: state.priority,
        due_date: state.dueDate ?? null,
        head_index: entry.operation.index,
      };
      // Each drive's processor brings every operation, and so may another
      // server at the same moment: whoever has the row first counts it.
      const isNew = await trx
        .insertInto("webhook_issues")
        .values({ issue_id: issueId, workspace_id: workspace.id, ...seen })
        .onConflict((oc) => oc.column("issue_id").doNothing())
        .returning("issue_id")
        .executeTakeFirst();
      const before = isNew
        ? undefined
        : await trx
            .selectFrom("webhook_issues")
            .selectAll()
            .where("issue_id", "=", issueId)
            .forUpdate()
            .executeTakeFirst();
      if (before && entry.operation.index <= before.head_index)
        return undefined;
      if (!isNew)
        await trx
          .updateTable("webhook_issues")
          .set(seen)
          .where("issue_id", "=", issueId)
          .execute();

      if (
        operator.kind === "BOT" &&
        !(await mayTellOf(trx, entry.operation.action.id))
      )
        return undefined;

      const comment = newComment(type, input, state.comments);
      const isTold = comment && !(await this.isFirst(trx, issueId, comment.id));
      if (!isNews || isTold) return undefined;
      if (!(await this.isWatched(trx, workspace.id))) return undefined;

      const isMove = before && before.project_id !== state.projectId;
      const changes: Changes = {};
      if (type === "INIT_ISSUE" && !before) changes.added = true;
      // A status of another project says nothing beside one of this project.
      if (!isMove && movedStatus(type, state.statusId, before?.status_id))
        changes.status = {
          ...(before && { from: before.status_id }),
          to: state.statusId,
        };
      const assigned = newlyAssigned(
        type,
        input,
        assignees,
        before ? (JSON.parse(before.assignees) as string[]) : [],
      );
      if (assigned.length > 0) changes.assigned = assigned;
      if (type === "SET_PRIORITY" && before?.priority !== state.priority)
        changes.priority = {
          ...(before && { from: before.priority }),
          to: state.priority,
        };
      const dueDate = state.dueDate ?? null;
      if (
        type === "SET_DATES" &&
        input.dueDate !== undefined &&
        (!before || before.due_date !== dueDate)
      )
        changes.dueDate = {
          ...(before && { from: before.due_date }),
          to: dueDate,
        };
      if (comment)
        changes.comments = [{ id: comment.id, internal: !!comment.internal }];
      if (type === "ARCHIVE") changes.archived = true;

      if (isMove) await this.moved(trx, issueId, before.project_id);
      if (type === "RESTORE") await this.restored(trx, issueId);
      if (isNothing(changes)) return undefined;
      return gather(
        trx,
        {
          id: `${issueId}:${doerKey(doer)}`,
          issueId,
          workspaceId: workspace.id,
          doer,
          changes,
          projectIds: [state.projectId],
        },
        now,
      );
    });
    if (due !== undefined) this.onGathered(due);
  }

  /** False when the comment was here before, under another index of the same operation. */
  private async isFirst(trx: Db, issueId: string, commentId: string) {
    const row = await trx
      .insertInto("webhook_comments")
      .values({ comment_id: `${issueId}:${commentId}`, at: this.clock.now() })
      .onConflict((oc) => oc.doNothing())
      .returning("comment_id")
      .executeTakeFirst();
    return row !== undefined;
  }

  /** Nobody's housekeeping, nothing from long ago, and nothing that GitHub had all along. */
  private isNews(
    entry: OperationWithContext,
    type: string,
    state: IssueState,
    bot: boolean,
  ): boolean {
    let at = timeOf(entry);
    if (bot && type === "INIT_ISSUE") {
      // An import brings issues of any age; a new one is news here too.
      if (!state.createdAt) return false;
      at = new Date(state.createdAt);
    } else if (isBotChore(type, inputOf(entry) ?? {}, bot)) return false;
    if (type === "APPLY_REMOTE") {
      const { remoteUpdatedAt } = inputOf<{ remoteUpdatedAt?: string }>(entry);
      if (remoteUpdatedAt) at = new Date(remoteUpdatedAt);
    }
    return this.clock.nowMs() - at.getTime() <= OLD_MS;
  }

  private doerOf(
    entry: OperationWithContext,
    type: string,
    input: Record<string, unknown>,
    state: IssueState,
    operator: ReturnType<typeof operatorOf<AgentInfo>>,
    workspace: WorkspaceAccess,
  ): Doer {
    if (operator.kind === "AGENT")
      return { kind: "AGENT", id: operator.agent.id };
    if (operator.kind === "HUMAN")
      return { kind: "PERSON", address: operator.address };
    const github = (login: string | null | undefined): Doer => {
      const member = memberOfLogin(login, workspace.members);
      return member
        ? { kind: "PERSON", address: member.address }
        : { kind: "GITHUB", login: login ?? null };
    };
    if (type === "APPLY_REMOTE") return github(null);
    const webhook = webhookDoing(type, input, state.comments);
    if (webhook !== null) return { kind: "WEBHOOK", name: webhook };
    const by = signedFor(entry, workspace, state.comments);
    if (by?.kind === "AGENT") return { kind: "AGENT", id: by.agent.id };
    if (by)
      return {
        kind: "PERSON",
        address: by.address,
        ...(by.through && { through: by.through }),
      };
    const label =
      type === "ADD_COMMENT" &&
      newComment(type, input, state.comments)?.author?.label;
    if (label) return { kind: "ISSUEYARD", label };
    if (type === "INIT_ISSUE" && input.source === "GITHUB")
      return github(state.createdBy?.githubLogin);
    if (type === "IMPORT_REMOTE_COMMENT")
      return github(
        newComment(type, input, state.comments)?.github?.authorLogin,
      );
    if (typeof input.reason === "string" && input.reason.startsWith("PR_"))
      return github(null);
    return { kind: "ISSUEYARD" };
  }

  /** What waits of an issue that moved is only for those who may know both projects. */
  private async moved(trx: Db, issueId: string, from: string): Promise<void> {
    for (const row of await this.waiting(trx, issueId)) {
      const { status: _, ...changes } = JSON.parse(row.changes) as Changes;
      const projects = new Set(JSON.parse(row.project_ids) as string[]);
      projects.add(from);
      await this.rewrite(trx, row, changes, [...projects]);
    }
  }

  /** An issue that came back wasn't archived, for a chat that heard of neither. */
  private async restored(trx: Db, issueId: string): Promise<void> {
    for (const row of await this.waiting(trx, issueId)) {
      const { archived, ...changes } = JSON.parse(row.changes) as Changes;
      if (archived) await this.rewrite(trx, row, changes);
    }
  }

  private waiting(trx: Db, issueId: string) {
    return trx
      .selectFrom("webhook_changes")
      .selectAll()
      .where("issue_id", "=", issueId)
      .forUpdate()
      .execute();
  }

  private async rewrite(
    trx: Db,
    row: { id: string; version: number },
    changes: Changes,
    projects?: string[],
  ): Promise<void> {
    if (isNothing(changes)) {
      await trx
        .deleteFrom("webhook_changes")
        .where("id", "=", row.id)
        .execute();
      return;
    }
    await trx
      .updateTable("webhook_changes")
      .set({
        changes: JSON.stringify(changes),
        ...(projects && { project_ids: JSON.stringify(projects) }),
        version: row.version + 1,
      })
      .where("id", "=", row.id)
      .execute();
  }

  /** An issue that is gone: what waited of it goes too, and the last thing said is that it was deleted. */
  private async deleted(
    issueId: string,
    entry: OperationWithContext,
  ): Promise<void> {
    const now = this.clock.nowMs();
    const isOld = now - timeOf(entry).getTime() > OLD_MS;
    const existing = await this.db
      .selectFrom("webhook_issues")
      .select("workspace_id")
      .where("issue_id", "=", issueId)
      .executeTakeFirst();
    if (!existing) return;
    const noted = behind(issueId);
    const signer = signerOf(entry);
    const workspace = await this.access.workspace(existing.workspace_id);
    const isBot = workspace
      ? signedByBot(signer, workspace.bot, operationTime(entry))
      : signer.appKey !== null && signer.appKey === this.hostKey();
    const address =
      noted?.address ?? (isBot ? null : signer.address) ?? deleterOf(issueId);
    const doer: Doer = address
      ? { kind: "PERSON", address: address.toLowerCase() }
      : { kind: "ISSUEYARD" };
    const due = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .deleteFrom("webhook_issues")
        .where("issue_id", "=", issueId)
        .returningAll()
        .executeTakeFirst();
      if (!row) return undefined;
      const waiting = await trx
        .deleteFrom("webhook_changes")
        .where("issue_id", "=", issueId)
        .returningAll()
        .execute();
      const wasNew = waiting.some(
        (one) => (JSON.parse(one.changes) as Changes).added,
      );
      if (wasNew || isOld || !(await this.isWatched(trx, row.workspace_id)))
        return undefined;
      const projects = waiting.flatMap(
        (one) => JSON.parse(one.project_ids) as string[],
      );
      return gather(
        trx,
        {
          id: `${issueId}:deleted`,
          issueId,
          workspaceId: row.workspace_id,
          doer,
          changes: { deleted: { title: row.title, number: row.number } },
          projectIds: [...new Set([...projects, row.project_id])],
        },
        now,
      );
    });
    if (due !== undefined) this.onGathered(due);
  }
}
