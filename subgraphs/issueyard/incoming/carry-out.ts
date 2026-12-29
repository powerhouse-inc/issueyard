/**
 * Writes what came in to Issueyard, the way the bots of other apps do
 * (`bots/changes.ts`): the Switchboard signs, so what a webhook may do is
 * held to here. It adds issues to its one project, comments on those it
 * added, and closes and opens them again. Everything is read in the name of
 * whoever answers for the webhook.
 */
import { Issue as IssueModel } from "../../../document-models/issue/index.js";
import { throughWebhook } from "../../../document-models/shared/webhook-label.js";
import type { StatusRecord } from "../../../processors/agent-gateway/index.js";
import {
  claimRef,
  dropRef,
  findRef,
  hashOf,
  isThere,
  noteWriting,
  setRef,
  webhookDb,
  type Arrival,
  type Incoming,
  type RefRow,
} from "../../../processors/webhooks/index.js";
import { randomUUID } from "node:crypto";
import type { BotContext, Call } from "../bots/agreement.js";
import {
  actionIds,
  addOne,
  send,
  topKey,
  wasDone,
  type NewIssue,
  type WriteContext,
  type Writer,
} from "../bots/changes.js";
import { statusIn } from "../bots/tools.js";
import {
  afresh,
  holds,
  issueById,
  statusOf,
  yardOf,
  type Issue,
  type Project,
  type Yard,
} from "../bots/yard.js";
import { outsideLine } from "./text.js";
import type { Item } from "./read.js";

/** What became of an item. */
export type Outcome = {
  result: Arrival;
  issueId: string | null;
  /** What wasn't done as asked, in words for the sender and the page. */
  note: string | null;
};

export type World = {
  /** Asks a subgraph in the name of whoever answers for the webhook. */
  ask: Call;
  writer: Writer;
  signal: AbortSignal;
};

/** The same comment again within this is the same comment. */
const SAME_COMMENT_MS = 60 * 60_000;

export type Yarded = { ctx: BotContext; yard: Yard; project: Project };

export async function yardFor(hook: Incoming, world: World): Promise<Yarded> {
  const ctx: BotContext = {
    driveId: hook.driveId,
    types: null,
    readers: [hook.row.made_by],
    now: Date.now(),
    signal: world.signal,
    ask: world.ask,
    names: () => Promise.resolve(new Map<string, string>()),
    memory: new Map(),
  };
  const yard = await yardOf(ctx);
  const project = yard.projects.find(({ id }) => id === hook.row.project_id);
  if (!project || project.archivedAt)
    throw new Error("The webhook's project isn't there.");
  return { ctx, yard, project };
}

const said = (parts: (string | false)[]) =>
  parts.filter(Boolean).join(" ") || null;

const CIRCLES =
  "Not told to other webhooks: it looks as if the news go round in circles.";

export class CarryOut {
  private readonly hook: Incoming;
  private readonly world: World;
  private readonly body: string;
  private readonly yarded: Yarded;

  constructor(hook: Incoming, world: World, body: string, yarded: Yarded) {
    this.hook = hook;
    this.world = world;
    this.body = body;
    this.yarded = yarded;
  }

  async item(item: Item): Promise<Outcome> {
    const { row } = this.hook;
    const db = webhookDb();
    if (item.id === null)
      return this.add(item, randomUUID(), new Date().toISOString());
    const ref = hashOf(item.id);
    const known = await findRef(db, row.id, ref);
    if (known?.issue_id) {
      if (await isThere(known.issue_id))
        return this.again(item, known, known.issue_id);
      await dropRef(db, known);
    }
    if (item.state === "solved")
      return {
        result: "NOTHING",
        issueId: null,
        note: "Nothing was open under this id.",
      };
    if (item.title === null)
      return {
        result: "REFUSED",
        issueId: null,
        note: 'There is no issue with this id yet, so it needs a "title".',
      };
    const claimed = await claimRef(db, row.id, ref, new Date());
    // Somebody else was faster, on another server of the same database.
    if (claimed.issue_id) return this.again(item, claimed, claimed.issue_id);
    const added = await this.add(item, claimed.change_id, claimed.made_at);
    await setRef(db, claimed, { issue_id: added.issueId });
    return added;
  }

  private writing(changeId: string): WriteContext {
    const { ctx } = this.yarded;
    return { ...afresh(ctx), writer: this.world.writer, changeId };
  }

  private note(issueId: string, ids: string[]) {
    return noteWriting(
      this.hook.row,
      this.body,
      issueId,
      ids,
      this.yarded.yard.projects,
    );
  }

  /** The status new issues start with: the webhook's, or the project's first one. */
  private startOf(): StatusRecord {
    const { project } = this.yarded;
    const { status_id } = this.hook.row;
    return (
      project.statuses.find(({ id }) => id === status_id) ??
      statusIn(project, "unstarted")
    );
  }

  // ---- A new issue ----

  private async add(
    item: Item,
    changeId: string,
    at: string,
  ): Promise<Outcome> {
    const { row } = this.hook;
    const { yard, project } = this.yarded;
    const own = JSON.parse(row.label_ids) as string[];
    const named = item.labels.map((name) => ({
      name,
      label: project.labels.find(
        (label) => label.name.toLowerCase() === name.toLowerCase(),
      ),
    }));
    const wanted = new Set([
      ...own,
      ...named.flatMap(({ label }) => (label ? [label.id] : [])),
    ]);
    const unknown = named.filter(({ label }) => !label);
    const isAssigned =
      row.assignee !== null && holds(yard, row.assignee, "GUEST");
    const issue: NewIssue = {
      project,
      title: item.title!,
      description: item.description,
      status: this.startOf(),
      priority: item.priority ?? (row.priority as NewIssue["priority"]),
      assignees: isAssigned ? [row.assignee!] : [],
      labels: project.labels.filter(({ id }) => wanted.has(id)),
      startDate: null,
      dueDate: null,
      parent: null,
    };
    const ctx = this.writing(changeId);
    const key = await topKey(ctx, yard, project, issue.status.id);
    let isTold = true;
    const issueId = await addOne(
      ctx,
      yard,
      issue,
      0,
      at,
      new Map([[issue, key]]),
      { label: throughWebhook(row.name) },
      async (id) => {
        ({ isTold } = await this.note(id, actionIds(changeId, "issue 0", 1)));
      },
    );
    return {
      result: "ADDED",
      issueId,
      note: said([
        unknown.length > 0 &&
          `The project has no label ${unknown.map(({ name }) => `“${outsideLine(name, 40)}”`).join(", ")}.`,
        !isTold && CIRCLES,
      ]),
    };
  }

  // ---- One that is there ----

  private async again(
    item: Item,
    ref: RefRow,
    issueId: string,
  ): Promise<Outcome> {
    const { ctx, yard } = this.yarded;
    const there = (note: string | null = null): Outcome => ({
      result: "THERE",
      issueId,
      note,
    });
    const issue = await issueById(ctx, yard, issueId);
    // Somebody moved it to where this webhook has nothing to do.
    if (issue?.project.id !== this.hook.row.project_id)
      return {
        result: "THERE",
        issueId: null,
        note: "The issue is in another project now.",
      };
    const now = statusOf(issue)?.category;
    const isClosed = now === "COMPLETED" || now === "CANCELED";
    // Where people decide the status, only words are left.
    const isFixed =
      issue.state.archivedAt != null ||
      issue.state.github?.tracking === "TRACKED";
    const want =
      item.state === "solved" && !isClosed
        ? "SOLVED"
        : item.state === "open" && now === "COMPLETED"
          ? "REOPENED"
          : null;
    const moves = isFixed ? null : want;
    const fixedNote =
      isFixed && want !== null
        ? issue.state.archivedAt != null
          ? "The issue is archived, so its status didn't change."
          : "The issue is synced with GitHub, so its status didn't change."
        : null;
    const comment =
      item.comment ??
      (want === "SOLVED"
        ? "Solved."
        : want === "REOPENED"
          ? "It happened again."
          : null);
    if (comment === null) return there(fixedNote);
    return this.say(issue, ref, comment, moves, fixedNote, () =>
      there(fixedNote),
    );
  }

  /** A comment, and the status it goes with. */
  private async say(
    issue: Issue,
    ref: RefRow,
    comment: string,
    moves: "SOLVED" | "REOPENED" | null,
    fixedNote: string | null,
    there: () => Outcome,
  ): Promise<Outcome> {
    const db = webhookDb();
    const words = hashOf(comment);
    // With a status it isn't: that one has been changed since.
    const isSame =
      moves === null &&
      ref.said === words &&
      Date.now() - Date.parse(ref.said_at ?? "") < SAME_COMMENT_MS;
    const changeId = isSame ? ref.said_change_id! : randomUUID();
    const saidAt = isSame ? ref.said_at! : new Date().toISOString();
    const ctx = this.writing(changeId);
    if (isSame && (await wasDone(ctx, { on: issue.id, at: saidAt })))
      return there();
    if (!isSame)
      await setRef(db, ref, {
        said: words,
        said_change_id: changeId,
        said_at: saidAt,
      });
    const { project } = issue;
    const status =
      moves === "SOLVED"
        ? statusIn(project, "completed")
        : moves === "REOPENED"
          ? this.startOf()
          : undefined;
    // The same moment for both: it says whose the status is.
    const at = new Date().toISOString();
    const [commentId] = actionIds(changeId, "comment", 1);
    const actions = [
      IssueModel.actions.addComment({
        id: commentId,
        body: comment,
        parentId: null,
        // What the Switchboard signs doesn't reach GitHub, so it doesn't look so.
        internal: issue.state.github?.tracking === "TRACKED",
        actorLabel: throughWebhook(this.hook.row.name),
        at,
      }),
      ...(status
        ? [
            IssueModel.actions.setStatus({
              statusId: status.id,
              sortKey: await topKey(ctx, this.yarded.yard, project, status.id),
              at,
            }),
          ]
        : []),
    ];
    const { isTold } = await this.note(
      issue.id,
      actionIds(changeId, "change", actions.length),
    );
    await send(ctx, issue.id, "change", actions);
    return {
      result: moves ?? "COMMENTED",
      issueId: issue.id,
      note: said([fixedNote ?? false, !isTold && CIRCLES]),
    };
  }
}
