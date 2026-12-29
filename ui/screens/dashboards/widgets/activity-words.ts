// What an entry of the activity feed says (11 "Activity feed"): what somebody
// did to which issue, and what came of it where the entry knows that.
import { memberLabel } from "../../../../document-models/shared/handles.js";
import { formatDate, t, type MessageKey } from "../../../strings/index.js";
import type { ViewsWorkspace } from "../../views/model/workspace.js";
import type { ActivityRow } from "../api.js";

type Entry = Pick<ActivityRow, "type" | "family" | "summary" | "issueKey">;
type Known = Pick<ViewsWorkspace, "projects" | "members">;

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function activityWords(row: Entry, data: Known | undefined): string {
  const key = row.issueKey ?? t("dashboards.activity.anIssue");
  return (
    exactly(row, key, data) ??
    `${t(`dashboards.activity.verb.${row.family}` as MessageKey)} ${key}`
  );
}

function exactly(
  { type, summary }: Entry,
  key: string,
  data: Known | undefined,
): string | undefined {
  const projects = data?.projects ?? [];
  const labelName = () =>
    projects.flatMap((p) => p.labels).find((l) => l.id === summary.labelId)
      ?.name;
  const person = () => {
    if (text(summary.githubLogin)) return text(summary.githubLogin);
    const address = text(summary.address).toLowerCase();
    const member = data?.members.find((m) => m.address === address);
    return member && memberLabel(member);
  };
  switch (type) {
    case "set_status": {
      const status = projects
        .flatMap((p) => p.statuses)
        .find((s) => s.id === summary.to)?.name;
      return status && t("dashboards.activity.status", { key, status });
    }
    case "add_label":
    case "remove_label": {
      const label = labelName();
      return label && t(`dashboards.activity.${type}`, { key, label });
    }
    case "add_assignee":
    case "remove_assignee": {
      const name = person();
      return name && t(`dashboards.activity.${type}`, { key, person: name });
    }
    case "set_agent":
    case "agent_working":
    case "agent_finished":
      return t(
        type === "agent_finished"
          ? "dashboards.activity.agent_finished"
          : "dashboards.activity.agent_working",
        { key },
      );
    case "add_relation":
      switch (summary.kind) {
        case "BLOCKS":
          return t("dashboards.activity.blocks", { key });
        case "DUPLICATES":
          return t("dashboards.activity.duplicates", { key });
        default:
          return t("dashboards.activity.relates", { key });
      }
    case "archive":
    case "restore":
      return t(`dashboards.activity.${type}`, { key });
    case "set_description":
      return t("dashboards.activity.description", { key });
    case "set_title":
      return t("dashboards.activity.title", { key });
    case "set_priority": {
      const to = changeOf(summary, "priority");
      if (!text(to)) return undefined;
      return to === "NONE"
        ? t("dashboards.activity.noPriority", { key })
        : t("dashboards.activity.priority", {
            key,
            priority: t(`priority.${text(to)}` as MessageKey),
          });
    }
    case "set_dates": {
      const due = changeOf(summary, "dueDate");
      if (due === undefined) return undefined;
      return text(due)
        ? t("dashboards.activity.due", { key, date: formatDate(text(due)) })
        : t("dashboards.activity.notDue", { key });
    }
    default:
      return undefined;
  }
}

/** What a field became; undefined when the entry isn't about it. */
function changeOf(summary: Entry["summary"], field: string): unknown {
  const changes = Array.isArray(summary.changes) ? summary.changes : [];
  return (changes as { field?: string; to?: unknown }[]).find(
    (change) => change.field === field,
  )?.to;
}
