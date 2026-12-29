import { useDeferredValue, useMemo } from "react";
import { StatusIcon } from "../../components/status-icon.js";
import { Button } from "../../components/ui/button.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { isClosed } from "../../lib/statuses.js";
import type { IssueDocument, ProjectDocument } from "../../lib/workspace.js";
import { issueKey } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { similarIssues } from "./similar.js";

const MOST = 6;

/**
 * Issues that the new one may repeat, under its title (05 "New-issue
 * dialog"). The line keeps its height when it is empty, so nothing moves
 * while somebody types.
 */
export function SimilarHint(props: {
  title: string;
  issues: IssueDocument[];
  projects: ProjectDocument[];
  onOpen: (key: string) => void;
  onRelate: (issue: IssueDocument) => void;
}) {
  const title = useDeferredValue(props.title);
  const { issues, projects } = props;
  const found = useMemo(() => {
    const projectOf = (issue: IssueDocument) =>
      projects.find((p) => p.header.id === issue.state.global.projectId)?.state
        .global;
    const statusOf = (issue: IssueDocument) =>
      projectOf(issue)?.statuses.find(
        (status) => status.id === issue.state.global.statusId,
      );
    return similarIssues(
      title,
      issues.filter((issue) => !projectOf(issue)?.archivedAt),
      (issue) => isClosed(statusOf(issue)?.category ?? "UNSTARTED"),
    )
      .slice(0, MOST)
      .map((issue) => ({
        issue,
        status: statusOf(issue),
        key: issueKey(
          projectOf(issue)?.key,
          issue.state.global.number,
          issue.header.id,
        ),
      }));
  }, [title, issues, projects]);
  const [first, ...others] = found;
  const row = ({ issue, status, key }: (typeof found)[number]) => (
    <>
      <button
        type="button"
        title={issue.state.global.title}
        aria-label={t("issue.new.similar.open", {
          key,
          title: issue.state.global.title,
        })}
        className="flex min-w-0 items-center gap-1.5 rounded-sm hover:underline"
        onClick={() => props.onOpen(key)}
      >
        {status && (
          <StatusIcon category={status.category} color={status.color} />
        )}
        <span className="shrink-0 tabular-nums">{key}</span>
        <span className="truncate text-foreground">
          {issue.state.global.title}
        </span>
      </button>
      <Button
        variant="ghost"
        size="sm"
        className="h-6 shrink-0 px-1.5 text-xs"
        aria-label={t("issue.new.similar.relateTo", { key })}
        onClick={() => props.onRelate(issue)}
      >
        {t("issue.new.similar.relate")}
      </Button>
    </>
  );
  return (
    <div
      role="status"
      className="flex h-6 items-center gap-1.5 px-2 text-xs text-muted-foreground"
    >
      {first && (
        <>
          <span className="shrink-0">{t("issue.new.similar")}</span>
          {row(first)}
          {others.length > 0 && (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 shrink-0 px-1.5 text-xs"
                >
                  {t("issue.new.similar.more", { count: others.length })}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 p-2">
                <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {others.map((one) => (
                    <li
                      key={one.issue.header.id}
                      className="flex items-center justify-between gap-1.5"
                    >
                      {row(one)}
                    </li>
                  ))}
                </ul>
              </PopoverContent>
            </Popover>
          )}
        </>
      )}
    </div>
  );
}
