/**
 * What an AI may read of Issueyard's documents when another app reads them by
 * itself. Only what is named here goes out; for everything else, and for
 * everything in a drive that isn't a whole workspace, or when somebody who
 * reads along isn't in it, nothing does. So people are names here, never
 * addresses, and agents, their keys and computers, GitHub connections,
 * private views, rosters and accounts stay inside.
 */
import type { GlobalStateOf } from "document-model";
import type { Initiative } from "../../../document-models/initiative/index.js";
import type { PlanState } from "../../../processors/agent-gateway/index.js";
import { Refusal, type BotContext, type StoredRecord } from "./agreement.js";
import {
  actorsFor,
  INITIATIVE,
  ISSUE,
  issueById,
  lyingHere,
  namesFor,
  PLAN,
  PROJECT,
  statusOf,
  WORKSPACE,
  yardOf,
  type Yard,
} from "./yard.js";

type Cleaned = Pick<StoredRecord, "id" | "name" | "state">;
type Cleaner = (
  record: StoredRecord,
  yard: Yard,
  ctx: BotContext,
) => Promise<Cleaned | undefined>;

const CLEANERS: Record<string, Cleaner> = {
  [WORKSPACE]: async ({ id }, yard, ctx) => {
    if (id !== yard.workspace.id) return undefined;
    const name = await namesFor(ctx, yard);
    return {
      id,
      name: yard.workspace.name,
      state: {
        name: yard.workspace.name,
        projects: yard.projects.map(({ key, name: called }) => ({
          key,
          name: called,
        })),
        members: yard.workspace.members
          .filter(({ address }) => yard.roles.has(address))
          .map(({ address }) => name(address)),
      },
    };
  },

  [PROJECT]: async ({ id }, yard, ctx) => {
    const project = yard.projects.find((one) => one.id === id);
    if (!project) return undefined;
    const name = await namesFor(ctx, yard);
    return {
      id,
      name: `${project.key} ${project.name}`,
      state: {
        key: project.key,
        name: project.name,
        description: project.description,
        lead: project.leadAddress ? name(project.leadAddress) : null,
        archivedAt: project.archivedAt,
        statuses: project.statuses.map(({ name: called, category }) => ({
          name: called,
          category,
        })),
        labels: project.labels.map(({ name: called }) => called),
        cycles: project.cycles.map(
          ({ name: called, goal, startDate, endDate, completedAt }) => ({
            name: called,
            goal,
            startDate,
            endDate,
            completedAt,
          }),
        ),
        repositories: project.repositories.map(
          (one) => `${one.owner}/${one.name}`,
        ),
      },
    };
  },

  [ISSUE]: async ({ id }, yard, ctx) => {
    const issue = await issueById(ctx, yard, id);
    if (!issue) return undefined;
    const { state, project, key } = issue;
    const [name, actor, here] = await Promise.all([
      namesFor(ctx, yard),
      actorsFor(ctx, yard),
      lyingHere(ctx, [
        ...state.relations.map(({ targetIssueId }) => targetIssueId),
        ...(state.parentId ? [state.parentId] : []),
      ]),
    ]);
    return {
      id,
      name: `${key} ${state.title}`,
      state: {
        key,
        project: project.key,
        title: state.title,
        description: state.description,
        status: statusOf(issue)?.name ?? null,
        priority: state.priority,
        assignees: state.assignees.map(({ address, githubLogin }) =>
          address ? name(address) : `@${githubLogin}`,
        ),
        labels: project.labels
          .filter((label) => state.labelIds.includes(label.id))
          .map((label) => label.name),
        estimate: state.estimate,
        startDate: state.startDate,
        dueDate: state.dueDate,
        // One in a restricted project isn't even hinted at.
        parentId:
          state.parentId && here.has(state.parentId) ? state.parentId : null,
        relations: state.relations
          .filter(({ targetIssueId }) => here.has(targetIssueId))
          .map(({ kind, targetIssueId }) => ({ kind, targetIssueId })),
        links: state.links.map(({ kind, title, url, state: how }) => ({
          kind,
          title,
          url,
          state: how,
        })),
        comments: state.comments
          .filter(({ deletedAt, redactedAt }) => !deletedAt && !redactedAt)
          .map(({ author, body, createdAt }) => ({
            author: actor(author),
            body,
            createdAt,
          })),
        createdAt: state.createdAt,
        createdBy: actor(state.createdBy),
        archivedAt: state.archivedAt,
      },
    };
  },

  [PLAN]: async (record, yard, ctx) => {
    const state = record.state as PlanState;
    if (!state.issueId || !(await issueById(ctx, yard, state.issueId)))
      return undefined;
    const actor = await actorsFor(ctx, yard);
    return {
      id: record.id,
      name: state.title,
      state: {
        issueId: state.issueId,
        number: state.number,
        title: state.title,
        body: state.body,
        reviewStatus: state.reviewStatus,
        status: state.status,
        comments: state.comments
          .filter(({ deletedAt }) => !deletedAt)
          .map(({ author, body, createdAt, resolvedAt }) => ({
            author: actor(author),
            body,
            createdAt,
            resolvedAt,
          })),
        updatedAt: state.updatedAt,
        updatedBy: actor(state.updatedBy),
      },
    };
  },

  [INITIATIVE]: async (record, yard, ctx) => {
    const state = record.state as GlobalStateOf<typeof Initiative>;
    const [name, actor] = await Promise.all([
      namesFor(ctx, yard),
      actorsFor(ctx, yard),
    ]);
    return {
      id: record.id,
      name: state.title,
      state: {
        title: state.title,
        description: state.description,
        status: state.status,
        priority: state.priority,
        owner: state.ownerAddress ? name(state.ownerAddress) : null,
        startDate: state.startDate,
        targetDate: state.targetDate,
        projects: yard.projects
          .filter(({ id }) => state.projectIds.includes(id))
          .map(({ key }) => key),
        updates: state.updates.map(({ author, body, createdAt }) => ({
          author: actor(author),
          body,
          createdAt,
        })),
      },
    };
  },
};

export async function clean(
  records: readonly StoredRecord[],
  ctx: BotContext,
): Promise<Cleaned[]> {
  if (!records.some(({ type }) => Object.hasOwn(CLEANERS, type))) return [];
  let yard: Yard;
  try {
    yard = await yardOf(ctx);
  } catch (error) {
    if (error instanceof Refusal) return [];
    throw error;
  }
  const kept: Cleaned[] = [];
  for (const record of records) {
    if (!Object.hasOwn(CLEANERS, record.type)) continue;
    const cleaned = await CLEANERS[record.type](record, yard, ctx);
    if (cleaned) kept.push(cleaned);
  }
  return kept;
}
