import { memberLabel } from "../../../document-models/shared/handles.js";
import {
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { shortAddress } from "../../lib/short-address.js";
import {
  atLeast,
  type ProjectDocument,
  type Role,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { CompactEmpty } from "../../shell/empty-state.js";
import { formatRelative, t } from "../../strings/index.js";
import { SettingsGroup, SettingsPage } from "./layout.js";
import { WebhookDeliveries } from "./webhook-deliveries.js";
import { WebhookDialog } from "./webhook-dialog.js";
import {
  useWebhooksApi,
  type Webhook,
  type WebhooksApi,
} from "./webhooks-api.js";

/** Settings → Webhooks against the workspace's owner. */
export function WorkspaceWebhooksRoute() {
  const { workspace, projects, role, me } = useWorkspace();
  const api = useWebhooksApi(workspace);
  return (
    <WorkspaceWebhooks
      workspace={workspace}
      projects={projects}
      role={role}
      me={me}
      api={api}
    />
  );
}

const sentenceOf = (failure: unknown) =>
  errorSentence(errorCodeOf(failure as Error));

/** Workspace → Webhooks (12 §5.9): where the workspace's news go. */
export function WorkspaceWebhooks(props: {
  workspace: WorkspaceDocument;
  projects: ProjectDocument[];
  role: Role | null;
  /** The signed-in address. */
  me: string | undefined;
  api: WebhooksApi | undefined;
  now?: Date;
}) {
  const { api, workspace } = props;
  const mayManage = atLeast(props.role, "admin");
  const [list, setList] = useState<Webhook[]>();
  const [canKeep, setCanKeep] = useState(true);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((n) => n + 1), []);
  const [open, setOpen] = useState<
    | { is: "add" }
    | { is: "edit" | "deliveries" | "remove"; webhook: Webhook }
    | undefined
  >();
  const close = () => setOpen(undefined);

  useEffect(() => {
    if (!mayManage || !api) return;
    let stale = false;
    api.list().then(
      (answer) => {
        if (stale) return;
        setList(answer.webhooks);
        setCanKeep(answer.canKeepAddresses);
        setFailed(false);
      },
      () => !stale && setFailed(true),
    );
    return () => {
      stale = true;
    };
  }, [api, mayManage, version]);

  const nameOf = (address: string) => {
    const member = workspace.state.global.members.find(
      (one) => one.address.toLowerCase() === address.toLowerCase(),
    );
    return member ? memberLabel(member) : shortAddress(address);
  };

  return (
    <SettingsPage
      scope="workspace"
      title={t("settings.webhooks")}
      description={t("webhooks.description")}
      action={
        mayManage && list && canKeep ? (
          <Button size="sm" onClick={() => setOpen({ is: "add" })}>
            {t("webhooks.add")}
          </Button>
        ) : undefined
      }
    >
      {!mayManage ? (
        <p className="rounded-md bg-muted px-4 py-2.5 text-xs">
          {t("webhooks.adminsOnly")}
        </p>
      ) : (
        <SettingsGroup title={t("webhooks.list")}>
          {!canKeep && (
            <p
              role="status"
              className="mb-2 rounded-md bg-muted px-4 py-2.5 text-xs"
            >
              {t("webhooks.noKey")}
            </p>
          )}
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
            canKeep && (
              <CompactEmpty art="empty">{t("webhooks.empty")}</CompactEmpty>
            )
          ) : (
            <ul className="flex flex-col divide-y">
              {list.map((webhook) => (
                <WebhookRow
                  key={webhook.id}
                  webhook={webhook}
                  api={api!}
                  madeBy={nameOf(webhook.madeBy)}
                  now={props.now}
                  onOpen={(is) => setOpen({ is, webhook })}
                  onChanged={reload}
                />
              ))}
            </ul>
          )}
        </SettingsGroup>
      )}
      {api && (open?.is === "add" || open?.is === "edit") && (
        <WebhookDialog
          api={api}
          webhook={open.is === "edit" ? open.webhook : undefined}
          madeBy={
            open.is === "edit" &&
            open.webhook.madeBy.toLowerCase() !== props.me?.toLowerCase()
              ? nameOf(open.webhook.madeBy)
              : undefined
          }
          projects={props.projects}
          onClose={close}
          onSaved={() => {
            close();
            reload();
          }}
        />
      )}
      {api && open?.is === "deliveries" && (
        <WebhookDeliveries
          api={api}
          webhook={open.webhook}
          slug={workspace.state.global.slug}
          now={props.now}
          onClose={close}
        />
      )}
      {api && open?.is === "remove" && (
        <RemoveDialog
          api={api}
          webhook={open.webhook}
          onClose={close}
          onRemoved={() => {
            close();
            reload();
          }}
        />
      )}
    </SettingsPage>
  );
}

function stateOf(webhook: Webhook, now?: Date): string {
  if (!webhook.lastAt || !webhook.lastResult) return t("webhooks.last.none");
  const when = formatRelative(webhook.lastAt, now);
  return webhook.lastResult === "SENT"
    ? t("webhooks.last.sent", { when })
    : webhook.lastResult === "FAILED"
      ? t("webhooks.last.failed", { when })
      : t("webhooks.last.waiting", { when });
}

function projectsOf(webhook: Webhook): string {
  if (webhook.allProjects) return t("webhooks.projects.all");
  const { projectIds, hiddenProjects } = webhook;
  return [
    projectIds.length > 0 &&
      t("webhooks.projects.some", { count: projectIds.length }),
    hiddenProjects > 0 &&
      t("webhooks.projects.hidden", { count: hiddenProjects }),
  ]
    .filter(Boolean)
    .join(", ");
}

function WebhookRow(props: {
  webhook: Webhook;
  api: WebhooksApi;
  madeBy: string;
  now?: Date;
  onOpen: (what: "edit" | "deliveries" | "remove") => void;
  onChanged: () => void;
}) {
  const { api, webhook } = props;
  const { id, name } = webhook;
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string }>();

  const does = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setSaid(undefined);
    try {
      await run();
      props.onChanged();
    } catch (failure) {
      setSaid({ ok: false, text: sentenceOf(failure) });
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setTesting(true);
    await does(async () => {
      const { result, reason } = await api.test(id);
      setSaid(
        result === "SENT"
          ? { ok: true, text: t("webhooks.test.sent") }
          : {
              ok: false,
              text: t("webhooks.test.failed", { reason: reason ?? "" }),
            },
      );
    });
    setTesting(false);
  };

  return (
    <li data-slot="webhook" className="flex flex-col gap-2 py-3.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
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
              webhook.host,
              t(
                webhook.form === "JSON"
                  ? "webhooks.form.json"
                  : "webhooks.form.chat",
              ),
              projectsOf(webhook),
            ].join(" · ")}
          </span>
          <span className="text-xs text-muted-foreground">
            {stateOf(webhook, props.now)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-label={t("webhooks.test.label", { name })}
            onClick={() => void test()}
          >
            {testing ? t("webhooks.testing") : t("webhooks.test")}
          </Button>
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
              <DropdownMenuItem onSelect={() => props.onOpen("edit")}>
                <Pencil aria-hidden />
                {t("webhooks.edit")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => props.onOpen("deliveries")}>
                <Rows3 aria-hidden />
                {t("webhooks.deliveries")}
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
                onSelect={() => props.onOpen("remove")}
              >
                <Trash2 aria-hidden />
                {t("webhooks.remove")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {webhook.stopped && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-muted px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 basis-56">
            {webhook.stopped === "MAKER_LEFT"
              ? t("webhooks.stopped.maker", { name: props.madeBy })
              : t("webhooks.stopped.address")}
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
            <Button
              size="sm"
              variant="outline"
              onClick={() => props.onOpen("edit")}
            >
              {t("webhooks.enterAddress")}
            </Button>
          )}
        </div>
      )}
      {said && (
        <p
          role={said.ok ? "status" : "alert"}
          className={
            said.ok
              ? "text-xs text-muted-foreground"
              : "text-xs text-destructive-text"
          }
        >
          {said.text}
        </p>
      )}
    </li>
  );
}

function RemoveDialog(props: {
  api: WebhooksApi;
  webhook: Webhook;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { name, host, id } = props.webhook;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const remove = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await props.api.remove(id);
      props.onRemoved();
    } catch (failure) {
      setError(sentenceOf(failure));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("webhooks.remove.title", { name })}</DialogTitle>
          <DialogDescription>
            {t("webhooks.remove.body", { host })}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-xs text-destructive-text">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void remove()}
          >
            {t("webhooks.remove.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
