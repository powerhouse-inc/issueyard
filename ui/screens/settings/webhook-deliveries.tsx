import { useEffect, useState } from "react";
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
import type {
  DeliveryResult,
  Webhook,
  WebhookDelivery,
  WebhooksApi,
} from "./webhooks-api.js";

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

/** The last deliveries of a webhook: when, what, which issue, and how it went. */
export function WebhookDeliveries(props: {
  api: WebhooksApi;
  webhook: Webhook;
  slug: string;
  now?: Date;
  onClose: () => void;
}) {
  const { api, webhook } = props;
  const [rows, setRows] = useState<WebhookDelivery[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api
      .deliveries(webhook.id)
      .then(setRows, (failure: unknown) =>
        setError(errorSentence(errorCodeOf(failure as Error))),
      );
  }, [api, webhook.id]);

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-tight">
            {t("webhooks.deliveries.title", { name: webhook.name })}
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
          <p className="py-4 text-sm text-muted-foreground">
            {t("webhooks.deliveries.empty")}
          </p>
        ) : (
          <ul
            // Scrolls by keyboard too.
            tabIndex={0}
            aria-label={t("webhooks.deliveries")}
            className="-mx-2 flex min-h-0 flex-col divide-y overflow-y-auto rounded-md px-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {rows.map((row) => (
              <Delivery key={row.id} row={row} {...props} />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Delivery(props: { row: WebhookDelivery; slug: string; now?: Date }) {
  const { row, slug, now } = props;
  const isAboutIssue = row.event.startsWith("issue.");
  const event = EVENTS[row.event];
  const details = [
    row.reason,
    row.tries > 1 && t("webhooks.deliveries.tries", { count: row.tries }),
    row.nextAt &&
      row.tries > 0 &&
      t("webhooks.deliveries.next", { when: formatRelative(row.nextAt, now) }),
  ].filter(Boolean);
  return (
    <li className="flex flex-col gap-0.5 py-2.5 text-xs">
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 text-sm break-words">
          {event ? t(event) : row.event}
          {isAboutIssue && (
            <>
              {" · "}
              {row.issueKey && row.event !== "issue.deleted" ? (
                <AppLink
                  href={paths.issue(slug, row.issueKey)}
                  className="rounded-xs underline-offset-4 hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {row.issueKey}
                </AppLink>
              ) : (
                (row.issueKey ??
                (row.issueId ? "" : t("webhooks.deliveries.hidden")))
              )}
            </>
          )}
        </span>
        <span
          className={cn(
            "shrink-0",
            row.result === "FAILED"
              ? "text-destructive-text"
              : "text-muted-foreground",
          )}
        >
          {t(RESULTS[row.result])}
        </span>
        <time
          dateTime={row.at}
          title={formatDateTime(row.at)}
          className="w-16 shrink-0 text-right text-muted-foreground"
        >
          {formatRelative(row.at, now)}
        </time>
      </div>
      {details.length > 0 && (
        <p className="text-muted-foreground">{details.join(" · ")}</p>
      )}
    </li>
  );
}
