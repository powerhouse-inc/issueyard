/** Looks up what gathered changes are called: people, statuses, the issue's key and its address. */
import { memberLabel } from "../../document-models/shared/handles.js";
import { driveAddress } from "../agent-gateway/index.js";
import type { WorkspaceAccess } from "../notifier/index.js";
import type { Changes, Doer } from "./changes.js";
import type { Label, News, Person, Status } from "./news.js";
import { excerptOf } from "./text.js";

const EXCERPT = 500;
const EMAIL = /\S@\S+\.\S/;

export type WorkspaceState = { name: string; slug: string };
export type ProjectState = {
  key: string;
  name: string;
  statuses: (Status & { id: string })[];
  labels?: (Label & { id: string })[];
};
export type IssueState = {
  projectId: string;
  number?: number | null;
  title: string;
  description?: string | null;
  statusId: string;
  priority: string;
  dueDate?: string | null;
  assignees: { address?: string | null; githubLogin?: string | null }[];
  labelIds?: string[];
  comments: {
    id: string;
    body: string;
    author?: { label?: string | null } | null;
    internal?: boolean;
    deletedAt?: string | null;
    redactedAt?: string | null;
  }[];
};

/** Where people open the workspace, or undefined while nobody told this server. */
function appAddress(workspaceId: string): string | undefined {
  const drive = driveAddress(workspaceId);
  if (drive) return `${drive}#`;
  const own = process.env.ISSUEYARD_CONNECT_URL?.trim();
  if (own) return own.replace(/\/+$/, "");
  const port = process.env.ISSUEYARD_CONNECT_PORT;
  return port ? `http://127.0.0.1:${port}` : undefined;
}

export function issueUrl(
  workspaceId: string,
  slug: string,
  key: string | null,
) {
  const app = appAddress(workspaceId);
  return app && key ? `${app}/${slug}/issue/${encodeURIComponent(key)}` : null;
}

/** A name that is an e-mail address stays here. */
const nameable = (name: string, otherwise: string) =>
  EMAIL.test(name) ? otherwise : name;

export function personOf(
  address: string | null,
  workspace: WorkspaceAccess,
): Person {
  const member = workspace.members.find((one) => one.address === address);
  return member
    ? {
        name: nameable(memberLabel(member), member.handle),
        handle: member.handle,
      }
    : { name: "Someone", handle: null };
}

/** A comment without the line under it that says what the message says already. */
const unsigned = ({ body, author }: IssueState["comments"][number]) => {
  const signature = author?.label ? `\n\n— ${author.label}` : "";
  return signature && body.endsWith(signature)
    ? body.slice(0, -signature.length)
    : body;
};

/** "the bot Helper" */
const means = (through: string | undefined) =>
  through && !EMAIL.test(through)
    ? { through: through.replace(/^through /, "") }
    : {};

function actorOf(doer: Doer, workspace: WorkspaceAccess): News["actor"] {
  switch (doer.kind) {
    case "PERSON":
      return {
        kind: "PERSON",
        ...personOf(doer.address, workspace),
        ...means(doer.through),
      };
    // Whoever an agent works for is who did it.
    case "AGENT": {
      const agent = workspace.agents.find((one) => one.id === doer.id);
      if (!agent) return { kind: "AGENT", name: "An agent", handle: null };
      return {
        kind: "AGENT",
        ...personOf(agent.onBehalfOf, workspace),
        ...means(`the agent ${agent.label}`),
      };
    }
    case "GITHUB":
      return {
        kind: "GITHUB",
        name: doer.login ? `${doer.login} on GitHub` : "GitHub",
        handle: doer.login,
      };
    case "WEBHOOK":
      return {
        kind: "WEBHOOK",
        name: nameable(`The webhook ${doer.name}`, "A webhook"),
        handle: null,
      };
    case "ISSUEYARD": {
      // "Ann, through the bot Helper", as the bot signs a comment.
      const [, name, through] =
        /^(.+?)(?:, (through .+))?$/s.exec(doer.label ?? "") ?? [];
      return name && !EMAIL.test(name)
        ? { kind: "PERSON", name, handle: null, ...means(through) }
        : { kind: "ISSUEYARD", name: "Issueyard", handle: null };
    }
  }
}

/** The changes with names, from what the documents hold now. */
export function newsOf(what: {
  at: Date;
  issueId: string;
  doer: Doer;
  changes: Changes;
  workspaceId: string;
  workspace: WorkspaceState;
  access: WorkspaceAccess;
  project: ProjectState & { id: string };
  /** Undefined for one that was deleted. */
  issue: IssueState | undefined;
}): News {
  const { access, changes, doer, issue, project, workspace } = what;
  const status = (id: string): Status | undefined => {
    const found = project.statuses.find((one) => one.id === id);
    return (
      found && {
        name: found.name,
        category: found.category,
        color: found.color,
      }
    );
  };
  const unknown: Status = { name: "another status", category: "UNSTARTED" };
  const number = changes.deleted ? changes.deleted.number : issue?.number;
  const key = number != null ? `${project.key}-${number}` : null;
  const self = doer.kind === "PERSON" ? doer.address : null;
  const people = (addresses: string[]) =>
    addresses.map((address) => ({
      ...personOf(address, access),
      ...(address === self && { self: true }),
    }));
  const members = new Set(access.members.map((one) => one.address));
  const assigned = (issue?.assignees ?? [])
    .map((one) => one.address?.toLowerCase() ?? "")
    .filter((address) => members.has(address));
  // Whoever was taken off again meanwhile isn't news.
  const added = changes.assigned?.filter((one) => assigned.includes(one)) ?? [];
  const comments = (changes.comments ?? []).flatMap((one) => {
    const comment = issue?.comments.find((held) => held.id === one.id);
    return comment && !comment.deletedAt && !comment.redactedAt
      ? [
          {
            id: one.id,
            internal: !!comment.internal,
            text: excerptOf(unsigned(comment), EXCERPT),
          },
        ]
      : [];
  });
  const labels = (issue?.labelIds ?? []).flatMap(
    (id) => project.labels?.find((one) => one.id === id) ?? [],
  );
  const before = changes.status?.from && status(changes.status.from);
  return {
    at: what.at.toISOString(),
    workspace: {
      id: what.workspaceId,
      name: workspace.name,
      slug: workspace.slug,
    },
    project: { id: project.id, key: project.key, name: project.name },
    issue: {
      id: what.issueId,
      key,
      title: changes.deleted?.title ?? issue?.title ?? "",
      status: (issue && status(issue.statusId)) ?? null,
      priority: issue?.priority ?? "NONE",
      dueDate: issue?.dueDate ?? null,
      assignees: people(assigned),
      labels: labels.map((one) => one.name),
      description: excerptOf(issue?.description ?? "", EXCERPT),
      commentCount: (issue?.comments ?? []).filter(
        (one) => !one.internal && !one.deletedAt && !one.redactedAt,
      ).length,
      url: changes.deleted
        ? null
        : issueUrl(what.workspaceId, workspace.slug, key),
    },
    cardLabels: labels,
    actor: actorOf(doer, access),
    ...(changes.added && { added: true }),
    ...(changes.status && {
      status: {
        ...(before && { before }),
        after: status(changes.status.to) ?? unknown,
      },
    }),
    ...(added.length > 0 && { assigned: people(added) }),
    ...(changes.priority && {
      priority: {
        ...("from" in changes.priority && { before: changes.priority.from }),
        after: changes.priority.to,
      },
    }),
    ...(changes.dueDate && {
      dueDate: {
        ...("from" in changes.dueDate && { before: changes.dueDate.from }),
        after: changes.dueDate.to,
      },
    }),
    ...(comments.length > 0 && { comments }),
    ...(changes.archived && { archived: true }),
    ...(changes.deleted && { deleted: true }),
  };
}
