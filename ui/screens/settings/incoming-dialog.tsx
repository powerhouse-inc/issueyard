import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { memberLabel } from "../../../document-models/shared/handles.js";
import { WEBHOOK_NAME_MAX } from "../../../document-models/shared/webhook-label.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { Priority } from "../../lib/index-api.js";
import { defaultStatus, orderedStatuses } from "../../lib/statuses.js";
import type {
  ProjectDocument,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { PRIORITY_LABEL } from "../issue/properties.js";
import { Group, hint, Tick } from "./webhook-dialog.js";
import type {
  IncomingApi,
  IncomingInput,
  IncomingMade,
  IncomingWebhook,
} from "./webhooks-api.js";

/** A choice of none; an empty value isn't one of a Select's. */
const NONE = "none";
const PRIORITIES: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"];

function Pick(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <Select value={props.value} onValueChange={props.onChange}>
        <SelectTrigger id={id} className="w-full min-w-0">
          <SelectValue placeholder={props.placeholder} />
        </SelectTrigger>
        <SelectContent>{props.children}</SelectContent>
      </Select>
    </div>
  );
}

/** Adds an incoming webhook, or changes one. */
export function IncomingDialog(props: {
  api: IncomingApi;
  /** The one to change; none to add one. */
  webhook?: IncomingWebhook;
  /** Who answers for it, when that is somebody else. */
  madeBy?: string;
  projects: ProjectDocument[];
  members: WorkspaceDocument["state"]["global"]["members"];
  onClose: () => void;
  onSaved: () => void;
  onMade: (made: IncomingMade) => void;
}) {
  const { webhook } = props;
  const projects = props.projects
    .map((one) => ({ id: one.header.id, ...one.state.global }))
    .filter((one) => !one.archivedAt && !one.restricted)
    .sort((a, b) => a.name.localeCompare(b.name));
  const [name, setName] = useState(webhook?.name ?? "");
  const [projectId, setProjectId] = useState(
    projects.find((one) => one.id === webhook?.projectId)?.id ??
      (!webhook && projects.length === 1 ? projects[0].id : ""),
  );
  const [statusId, setStatusId] = useState(webhook?.statusId ?? NONE);
  const [priority, setPriority] = useState<Priority>(
    webhook?.priority ?? "NONE",
  );
  const [labelIds, setLabelIds] = useState<string[]>(webhook?.labelIds ?? []);
  const [assignee, setAssignee] = useState(webhook?.assignee ?? NONE);
  const [secret, setSecret] = useState("");
  const [dropSecret, setDropSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "center" });
  }, [error]);
  const ids = useId();
  const project = projects.find((one) => one.id === projectId);
  const statuses = project?.statuses ?? [];
  // One that was deleted since is as good as none.
  const status = statuses.some((one) => one.id === statusId) ? statusId : NONE;
  const labels = project?.labels ?? [];
  const member = props.members.some(
    (one) => one.address.toLowerCase() === assignee.toLowerCase(),
  )
    ? assignee.toLowerCase()
    : NONE;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!project) return setError(t("incoming.dialog.project.pick"));
    const input: IncomingInput = {
      name: name.trim(),
      projectId,
      statusId: status === NONE ? null : status,
      priority,
      labelIds: labelIds.filter((id) => labels.some((one) => one.id === id)),
      assignee: member === NONE ? null : member,
      ...((secret || dropSecret) && { secret: dropSecret ? "" : secret }),
    };
    setBusy(true);
    setError(undefined);
    try {
      if (webhook) {
        await props.api.update(webhook.id, input);
        props.onSaved();
      } else props.onMade(await props.api.create(input));
    } catch (failure) {
      setError(errorSentence(errorCodeOf(failure as Error)));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-tight">
            {webhook
              ? t("incoming.dialog.edit", { name: webhook.name })
              : t("incoming.add")}
          </DialogTitle>
          <DialogDescription>
            {props.madeBy
              ? t("incoming.dialog.takesOver", { name: props.madeBy })
              : t("incoming.dialog.description")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-w-0 flex-col gap-5"
          onSubmit={(event) => void submit(event)}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`${ids}-name`}>{t("incoming.dialog.name")}</Label>
            <Input
              id={`${ids}-name`}
              required
              maxLength={WEBHOOK_NAME_MAX}
              autoComplete="off"
              placeholder={t("incoming.dialog.name.placeholder")}
              aria-describedby={`${ids}-name-hint`}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <p id={`${ids}-name-hint`} className={hint}>
              {t("incoming.dialog.name.hint")}
            </p>
          </div>
          {projects.length === 0 ? (
            <p role="status" className={hint}>
              {t("incoming.dialog.project.none")}
            </p>
          ) : (
            <Pick
              label={t("incoming.dialog.project")}
              value={projectId}
              onChange={setProjectId}
              placeholder={t("incoming.dialog.project.pick")}
            >
              {projects.map((one) => (
                <SelectItem key={one.id} value={one.id}>
                  {one.name}
                </SelectItem>
              ))}
            </Pick>
          )}
          {project && (
            <Group legend={t("incoming.dialog.starts")}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Pick
                  label={t("incoming.dialog.status")}
                  value={status}
                  onChange={setStatusId}
                >
                  <SelectItem value={NONE}>
                    {t("incoming.dialog.status.usual", {
                      status: defaultStatus(statuses, "UNSTARTED")?.name ?? "",
                    })}
                  </SelectItem>
                  {orderedStatuses(statuses).map((one) => (
                    <SelectItem key={one.id} value={one.id}>
                      {one.name}
                    </SelectItem>
                  ))}
                </Pick>
                <Pick
                  label={t("incoming.dialog.priority")}
                  value={priority}
                  onChange={(value) => setPriority(value as Priority)}
                >
                  {PRIORITIES.map((one) => (
                    <SelectItem key={one} value={one}>
                      {t(PRIORITY_LABEL[one])}
                    </SelectItem>
                  ))}
                </Pick>
                <Pick
                  label={t("incoming.dialog.assignee")}
                  value={member}
                  onChange={setAssignee}
                >
                  <SelectItem value={NONE}>
                    {t("incoming.dialog.assignee.none")}
                  </SelectItem>
                  {props.members.map((one) => (
                    <SelectItem
                      key={one.address}
                      value={one.address.toLowerCase()}
                    >
                      {memberLabel(one)}
                    </SelectItem>
                  ))}
                </Pick>
              </div>
              {labels.length > 0 && (
                <div
                  role="group"
                  aria-label={t("incoming.dialog.labels")}
                  className="mt-2 grid gap-1.5"
                >
                  <span className="text-sm font-medium">
                    {t("incoming.dialog.labels")}
                  </span>
                  <div className="grid max-h-40 gap-x-4 gap-y-1 overflow-y-auto p-0.5 sm:grid-cols-2">
                    {labels.map((label) => (
                      <Tick
                        key={label.id}
                        checked={labelIds.includes(label.id)}
                        onChange={(checked) =>
                          setLabelIds((held) =>
                            checked
                              ? [...held, label.id]
                              : held.filter((id) => id !== label.id),
                          )
                        }
                      >
                        <span className="break-words">{label.name}</span>
                      </Tick>
                    ))}
                  </div>
                </div>
              )}
            </Group>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor={`${ids}-secret`}>
              {t("incoming.dialog.secret")}
            </Label>
            <Input
              id={`${ids}-secret`}
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={256}
              disabled={dropSecret}
              aria-describedby={`${ids}-secret-hint`}
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
            />
            <p id={`${ids}-secret-hint`} className={hint}>
              {t("incoming.dialog.secret.hint")}{" "}
              {webhook?.hasSecret && t("webhooks.dialog.secret.kept")}
            </p>
            {webhook?.hasSecret && (
              <Tick checked={dropSecret} onChange={setDropSecret}>
                {t("webhooks.dialog.secret.remove")}
              </Tick>
            )}
          </div>
          {error && (
            <p
              ref={alert}
              role="alert"
              className="text-xs text-destructive-text"
            >
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={props.onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || projects.length === 0}>
              {busy
                ? t("incoming.dialog.saving")
                : t(webhook ? "webhooks.dialog.save" : "incoming.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
