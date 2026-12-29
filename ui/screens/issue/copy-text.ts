// The text of the copy actions (05 "Copy actions").
import { t } from "../../strings/index.js";

export type PromptIssue = {
  key: string;
  title: string;
  url: string;
  project: string;
  status: string;
  priority: string;
  assignees: string[];
  labels: string[];
  startDate: string | null;
  dueDate: string | null;
  parentKey: string | null;
  blocking: string[];
  pullRequests: string[];
  description: string;
};

/**
 * The agent prompt: an instruction, then a tagged block with the issue. The description was written by people, so the
 * block marks it as data.
 */
export function agentPrompt(issue: PromptIssue) {
  const list = (values: string[]) =>
    values.length ? values.join(", ") : "none";
  return [
    t("views.menu.agentPrompt", { key: issue.key }),
    "",
    "<issue>",
    `key: ${issue.key}`,
    `title: ${issue.title}`,
    `url: ${issue.url}`,
    `project: ${issue.project}`,
    `status: ${issue.status}`,
    `priority: ${issue.priority}`,
    `assignees: ${list(issue.assignees)}`,
    `labels: ${list(issue.labels)}`,
    `start: ${issue.startDate ?? "none"}`,
    `due: ${issue.dueDate ?? "none"}`,
    `parent: ${issue.parentKey ?? "none"}`,
    `blocking: ${list(issue.blocking)}`,
    `pull requests: ${list(issue.pullRequests)}`,
    `<description origin="workspace members">`,
    issue.description,
    "</description>",
    "</issue>",
  ].join("\n");
}
