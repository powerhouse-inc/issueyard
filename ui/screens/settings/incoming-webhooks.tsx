import {
  BookOpen,
  KeyRound,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Rows3,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { tell } from "../../lib/tell.js";
import { useOnReturn } from "../../lib/use-on-return.js";
import type {
  ProjectDocument,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { CompactEmpty } from "../../shell/empty-state.js";
import { formatRelative, t, type MessageKey } from "../../strings/index.js";
import { IncomingDialog } from "./incoming-dialog.js";
import { IncomingAddress } from "./incoming-guide.js";
import { SettingsGroup } from "./layout.js";
import { ConfirmWebhook, memberName, sentenceOf } from "./webhook-confirm.js";
import { DeliveryList, DeliveryRow } from "./webhook-deliveries.js";
import type {
  IncomingApi,
  IncomingResult,
  IncomingWebhook,
} from "./webhooks-api.js";

const LAST: Record<IncomingResult, MessageKey> = {
  ADDED: "incoming.result.ADDED",
  COMMENTED: "incoming.result.COMMENTED",
  SOLVED: "incoming.result.SOLVED",
  REOPENED: "incoming.result.REOPENED",
  THERE: "incoming.result.THERE",
  NOTHING: "incoming.result.NOTHING",
  REFUSED: "incoming.result.REFUSED",
};
const DELIVERED: Record<IncomingResult, MessageKey> = {
  ADDED: "incoming.delivery.ADDED",
  COMMENTED: "incoming.delivery.COMMENTED",
  SOLVED: "incoming.delivery.SOLVED",
  REOPENED: "incoming.delivery.REOPENED",
  THERE: "incoming.delivery.THERE",
  NOTHING: "incoming.delivery.NOTHING",
  REFUSED: "incoming.delivery.REFUSED",
};

type OnRow = "edit" | "deliveries" | "guide" | "renew" | "remove";

/** Webhooks → Coming in (11 "Coming in"): the addresses others post to. */
export function IncomingWebhooks(props: {
  api: IncomingApi;
  workspace: WorkspaceDocument;
  projects: ProjectDocument[];
  /** The signed-in address. */
  me: string | undefined;
  now?: Date;
}) {
  const { api, workspace, now } = props;
  const [list, setList] = useState<IncomingWebhook[]>();
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((n) => n + 1), []);
  useOnReturn(reload);
  const [open, setOpen] = useState<
    | { is: "add" }
    | { is: OnRow; webhook: IncomingWebhook }
    | { is: "address"; name: string; address: string; hasSecret: boolean }
  >();
  const close = () => setOpen(undefined);
  const saved = () => {
    close();
    reload();
  };

  useEffect(() => {
    let stale = false;
    api.list().then(
      (answer) => {
        if (stale) return;
        setList(answer);
        setFailed(false);
      },
      (error: unknown) => {
        tell(error);
        if (!stale) setFailed(true);
      },
    );
    return () => {
      stale = true;
    };
  }, [api, version]);

  return (
    <SettingsGroup
      title={t("incoming.list")}
      description={t("incoming.list.description")}
      action={
        list && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setOpen({ is: "add" })}
          >
            {t("incoming.add")}
          </Button>
        )
      }
    >
      {failed ? (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-2 text-xs text-destructive-text"
        >
          {t("webhooks.loadFailed")}
          <Button size="sm" variant="ghost" onClick={reload}>
            {t("webhooks.retry")}
          </Button>
        </p>
      ) : !list ? (
        <p role="status" className="py-4 text-xs text-muted-foreground">
          {t("webhooks.loading")}
        </p>
      ) : list.length === 0 ? (
        <CompactEmpty art="empty">{t("incoming.empty")}</CompactEmpty>
      ) : (
        <ul className="flex flex-col divide-y">
          {list.map((webhook) => (
            <IncomingRow
              key={webhook.id}
              webhook={webhook}
              api={api}
              madeBy={memberName(workspace, webhook.madeBy)}
              project={
                props.projects.find(
                  ({ header }) => header.id === webhook.projectId,
                )?.state.global.name
              }
              now={now}
              onOpen={(is) => setOpen({ is, webhook })}
              onChanged={reload}
            />
          ))}
        </ul>
      )}
      {(open?.is === "add" || open?.is === "edit") && (
        <IncomingDialog
          api={api}
          webhook={open.is === "edit" ? open.webhook : undefined}
          madeBy={
            open.is === "edit" &&
            open.webhook.madeBy.toLowerCase() !== props.me?.toLowerCase()
              ? memberName(workspace, open.webhook.madeBy)
              : undefined
          }
          projects={props.projects}
          members={workspace.state.global.members}
          onClose={close}
          onSaved={saved}
          onMade={({ webhook, address }) => {
            setOpen({
              is: "address",
              name: webhook.name,
              address,
              hasSecret: webhook.hasSecret,
            });
            reload();
          }}
        />
      )}
      {open?.is === "address" && (
        <IncomingAddress
          name={open.name}
          address={open.address}
          hasSecret={open.hasSecret}
          // Whoever tried it out meanwhile sees that something came.
          onClose={saved}
        />
      )}
      {open?.is === "guide" && (
        <IncomingAddress
          name={open.webhook.name}
          hasSecret={open.webhook.hasSecret}
          onClose={close}
        />
      )}
      {open?.is === "deliveries" && (
        <DeliveryList
          title={t("webhooks.deliveries.title", { name: open.webhook.name })}
          empty={t("incoming.deliveries.empty")}
          load={() => api.deliveries(open.webhook.id)}
          onClose={close}
          row={(row) => (
            <DeliveryRow
              what={t(DELIVERED[row.result])}
              issue={
                row.issueKey ||
                (!["NOTHING", "REFUSED"].includes(row.result) &&
                  !(row.result === "THERE" && !row.issueId && row.reason))
                  ? { key: row.issueKey, hidden: !row.issueId }
                  : undefined
              }
              failed={row.result === "REFUSED"}
              at={row.at}
              details={[
                row.reason,
                row.count > 1 &&
                  t("incoming.deliveries.count", { count: row.count }),
              ]}
              slug={workspace.state.global.slug}
              now={now}
            />
          )}
        />
      )}
      {open?.is === "renew" && (
        <ConfirmWebhook
          title={t("incoming.renew.title", { name: open.webhook.name })}
          body={t("incoming.renew.body")}
          confirm={t("incoming.renew.confirm")}
          run={() => api.renew(open.webhook.id)}
          onClose={close}
          onDone={({ webhook, address }) =>
            setOpen({
              is: "address",
              name: webhook.name,
              address,
              hasSecret: webhook.hasSecret,
            })
          }
        />
      )}
      {open?.is === "remove" && (
        <ConfirmWebhook
          title={t("incoming.remove.title", { name: open.webhook.name })}
          body={t("incoming.remove.body")}
          confirm={t("webhooks.remove.confirm")}
          run={() => api.remove(open.webhook.id)}
          onClose={close}
          onDone={saved}
        />
      )}
    </SettingsGroup>
  );
}

function IncomingRow(props: {
  webhook: IncomingWebhook;
  api: IncomingApi;
  madeBy: string;
  /** Its project's name; none when the reader can't open it. */
  project: string | undefined;
  now?: Date;
  onOpen: (what: OnRow) => void;
  onChanged: () => void;
}) {
  const { api, webhook, project, onOpen } = props;
  const { id, name } = webhook;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const does = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await run();
      props.onChanged();
    } catch (failure) {
      setError(sentenceOf(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li data-slot="incoming-webhook" className="flex flex-col gap-2 py-3.5">
      <div className="flex items-center gap-x-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium">{name}</span>
            {webhook.paused && (
              <Badge variant="secondary">{t("webhooks.state.paused")}</Badge>
            )}
            {webhook.stopped && (
              <Badge variant="outline" className="text-destructive-text">
                {t("webhooks.state.stopped")}
              </Badge>
            )}
          </span>
          <span className="text-xs break-words text-muted-foreground">
            {[
              project ? t("incoming.to", { project }) : t("incoming.to.hidden"),
              webhook.hasSecret && t("incoming.signed"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span className="text-xs text-muted-foreground">
            {webhook.lastAt && webhook.lastResult
              ? t("incoming.last", {
                  when: formatRelative(webhook.lastAt, props.now),
                  result: t(LAST[webhook.lastResult]),
                })
              : t("incoming.last.none")}
          </span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("webhooks.more", { name })}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuItem onSelect={() => onOpen("edit")}>
              <Pencil aria-hidden />
              {t("webhooks.edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpen("deliveries")}>
              <Rows3 aria-hidden />
              {t("webhooks.deliveries")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpen("guide")}>
              <BookOpen aria-hidden />
              {t("incoming.howTo")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpen("renew")}>
              <KeyRound aria-hidden />
              {t("incoming.renew")}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={busy}
              onSelect={() => void does(() => api.pause(id, !webhook.paused))}
            >
              {webhook.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              {t(webhook.paused ? "webhooks.resume" : "webhooks.pause")}
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => onOpen("remove")}
            >
              <Trash2 aria-hidden />
              {t("webhooks.remove")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {webhook.stopped && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-muted px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 basis-56">
            {webhook.stopped === "MAKER_LEFT"
              ? t("incoming.stopped.maker", { name: props.madeBy })
              : webhook.stopped === "PROJECT_GONE"
                ? t("incoming.stopped.project")
                : t("incoming.stopped.secret")}
          </span>
          {webhook.stopped === "MAKER_LEFT" ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void does(() => api.update(id, {}))}
            >
              {t("webhooks.takeOver")}
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => onOpen("edit")}>
              {webhook.stopped === "PROJECT_GONE"
                ? t("incoming.pickProject")
                : t("incoming.enterSecret")}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive-text">
          {error}
        </p>
      )}
    </li>
  );
}
