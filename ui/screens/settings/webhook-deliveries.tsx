import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { AppLink, paths } from "../../lib/links.js";
import { cn } from "../../lib/utils.js";
import {
  formatDateTime,
  formatRelative,
  t,
  type MessageKey,
} from "../../strings/index.js";
import type { DeliveryResult, Webhook, WebhooksApi } from "./webhooks-api.js";

const RESULTS: Record<DeliveryResult, MessageKey> = {
  SENT: "webhooks.deliveries.sent",
  FAILED: "webhooks.deliveries.failed",
  WAITING: "webhooks.deliveries.waiting",
};
const EVENTS: Record<string, MessageKey> = {
  "issue.added": "webhooks.delivery.issue.added",
  "issue.status_changed": "webhooks.delivery.issue.status_changed",
  "issue.assigned": "webhooks.delivery.issue.assigned",
  "issue.commented": "webhooks.delivery.issue.commented",
  "issue.priority_changed": "webhooks.delivery.issue.priority_changed",
  "issue.due_date_changed": "webhooks.delivery.issue.due_date_changed",
  "issue.archived": "webhooks.delivery.issue.archived",
  "issue.deleted": "webhooks.delivery.issue.deleted",
  left_out: "webhooks.delivery.left_out",
  test: "webhooks.delivery.test",
};

/** The last deliveries of a webhook, either way, newest first. */
export function DeliveryList<Row extends { id: string }>(props: {
  title: string;
  empty: string;
  load: () => Promise<Row[]>;
  row: (row: Row) => ReactNode;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState<string>();
  const load = useRef(props.load);
  useEffect(() => {
    load
      .current()
      .then(setRows, (failure: unknown) =>
        setError(errorSentence(errorCodeOf(failure as Error))),
      );
  }, []);

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-tight">
            {props.title}
          </DialogTitle>
          <DialogDescription>
            {t("webhooks.deliveries.description")}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-xs text-destructive-text">
            {error}
          </p>
        ) : !rows ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t("webhooks.loading")}
          </p>
        ) : rows.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">{props.empty}</p>
        ) : (
          <ul
            // Scrolls by keyboard too.
            tabIndex={0}
            aria-label={t("webhooks.deliveries")}
            className="-mx-2 flex min-h-0 flex-col divide-y overflow-y-auto rounded-md px-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {rows.map((row) => (
              <Fragment key={row.id}>{props.row(row)}</Fragment>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One of them: what, which issue, how it went and when. */
export function DeliveryRow(props: {
  what: string;
  /** Left out when it is about none; a key without a link when it is gone. */
  issue?: { key: string | null; hidden: boolean; gone?: boolean };
  /** Nothing when `what` says it already. */
  result?: string;
  failed?: boolean;
  at: string;
  details: (string | false | null)[];
  slug: string;
  now?: Date;
}) {
  const { issue, slug, now } = props;
  const details = props.details.filter(Boolean);
  const hasIssue = Boolean(issue && (issue.key || issue.hidden));
  return (
    <li className="flex flex-col gap-0.5 py-2.5 text-xs">
      <div className="flex items-baseline gap-2">
        <span
          className={cn(
            "min-w-0 flex-1 text-sm break-words",
            props.failed && !props.result && "text-destructive-text",
          )}
        >
          {props.what}
          {hasIssue && issue && (
            <>
              {" · "}
              {issue.key && !issue.gone ? (
                <AppLink
                  href={paths.issue(slug, issue.key)}
                  className="rounded-xs underline-offset-4 hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {issue.key}
                </AppLink>
              ) : (
                (issue.key ?? t("webhooks.deliveries.hidden"))
              )}
            </>
          )}
        </span>
        {props.result && (
          <span
            className={cn(
              "shrink-0",
              props.failed ? "text-destructive-text" : "text-muted-foreground",
            )}
          >
            {props.result}
          </span>
        )}
        <time
          dateTime={props.at}
          title={formatDateTime(props.at)}
          className="w-16 shrink-0 text-right text-muted-foreground"
        >
          {formatRelative(props.at, now)}
        </time>
      </div>
      {details.length > 0 && (
        <p className="break-words text-muted-foreground">
          {details.join(" · ")}
        </p>
      )}
    </li>
  );
}

/** What an outgoing webhook sent. */
export function WebhookDeliveries(props: {
  api: WebhooksApi;
  webhook: Webhook;
  slug: string;
  now?: Date;
  onClose: () => void;
}) {
  const { api, webhook, slug, now } = props;
  return (
    <DeliveryList
      title={t("webhooks.deliveries.title", { name: webhook.name })}
      empty={t("webhooks.deliveries.empty")}
      load={() => api.deliveries(webhook.id)}
      onClose={props.onClose}
      row={(row) => {
        const event = EVENTS[row.event];
        return (
          <DeliveryRow
            what={event ? t(event) : row.event}
            issue={
              row.event.startsWith("issue.")
                ? {
                    key: row.issueKey,
                    hidden: !row.issueId,
                    gone: row.event === "issue.deleted",
                  }
                : undefined
            }
            result={t(RESULTS[row.result])}
            failed={row.result === "FAILED"}
            at={row.at}
            details={[
              row.reason,
              row.tries > 1 &&
                t("webhooks.deliveries.tries", { count: row.tries }),
              row.nextAt !== null &&
                row.tries > 0 &&
                t("webhooks.deliveries.next", {
                  when: formatRelative(row.nextAt, now),
                }),
            ]}
            slug={slug}
            now={now}
          />
        );
      }}
    />
  );
}
