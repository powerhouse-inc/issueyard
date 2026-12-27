import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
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
import { RadioGroup, RadioGroupItem } from "../../components/ui/radio-group.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { ProjectDocument } from "../../lib/workspace.js";
import { t, type MessageKey } from "../../strings/index.js";
import {
  WEBHOOK_EVENTS,
  type Webhook,
  type WebhookEvent,
  type WebhookForm,
  type WebhookInput,
  type WebhooksApi,
} from "./webhooks-api.js";

const DEFAULT_EVENTS: WebhookEvent[] = [
  "ISSUE_ADDED",
  "STATUS_CHANGED",
  "ASSIGNED",
  "COMMENTED",
];
export const hint = "text-xs text-muted-foreground";

export function Group(props: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">{props.legend}</legend>
      {props.children}
    </fieldset>
  );
}

/** A box with its words beside it, tall enough for a finger. */
export function Tick(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-h-6 items-center gap-2">
      <Checkbox
        id={id}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={(checked) => props.onChange(checked === true)}
      />
      <Label htmlFor={id} className="min-w-0 flex-1 font-normal">
        {props.children}
      </Label>
    </div>
  );
}

function Choice(props: { value: string; label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <RadioGroupItem
        id={id}
        value={props.value}
        className="mt-0.5"
        aria-describedby={props.hint ? `${id}-hint` : undefined}
      />
      <div className="grid min-w-0 gap-0.5">
        <Label htmlFor={id} className="leading-5 font-normal">
          {props.label}
        </Label>
        {props.hint && (
          <p id={`${id}-hint`} className={hint}>
            {props.hint}
          </p>
        )}
      </div>
    </div>
  );
}

/** Adds a webhook, or changes one. The saved address and secret never come back here. */
export function WebhookDialog(props: {
  api: WebhooksApi;
  /** The one to change; none to add one. */
  webhook?: Webhook;
  /** Whom it works for, when that is somebody else. */
  madeBy?: string;
  projects: ProjectDocument[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { webhook } = props;
  const [name, setName] = useState(webhook?.name ?? "");
  const [address, setAddress] = useState("");
  const [all, setAll] = useState(webhook?.allProjects ?? true);
  const [picked, setPicked] = useState<string[]>(webhook?.projectIds ?? []);
  const [events, setEvents] = useState<WebhookEvent[]>(
    webhook?.events ?? DEFAULT_EVENTS,
  );
  const [onlyDone, setOnlyDone] = useState(webhook?.onlyDone ?? false);
  const [internal, setInternal] = useState(webhook?.internalComments ?? false);
  const [form, setForm] = useState<WebhookForm>(webhook?.form ?? "CHAT");
  const [secret, setSecret] = useState("");
  const [dropSecret, setDropSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const alert = useRef<HTMLParagraphElement>(null);
  // The dialog scrolls, and Enter sends it from any field.
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "center" });
  }, [error]);
  const ids = useId();
  const projects = props.projects
    .map((project) => ({
      id: project.header.id,
      ...project.state.global,
    }))
    .filter((one) => !one.archivedAt || picked.includes(one.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const hasRestricted = projects.some((one) => one.restricted);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!all && picked.length === 0)
      return setError(t("webhooks.dialog.projects.none"));
    if (events.length === 0) return setError(t("webhooks.dialog.events.none"));
    const input: WebhookInput = {
      name: name.trim(),
      ...(address.trim() && { address: address.trim() }),
      form,
      ...(form === "JSON" &&
        (secret || dropSecret) && { secret: dropSecret ? "" : secret }),
      events,
      onlyDone,
      internalComments: internal,
      allProjects: all,
      ...(!all && { projectIds: picked }),
    };
    setBusy(true);
    setError(undefined);
    try {
      if (webhook) await props.api.update(webhook.id, input);
      else await props.api.create(input);
      props.onSaved();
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
              ? t("webhooks.dialog.edit", { name: webhook.name })
              : t("webhooks.dialog.add")}
          </DialogTitle>
          <DialogDescription>
            {props.madeBy
              ? t("webhooks.dialog.takesOver", { name: props.madeBy })
              : t("webhooks.dialog.description")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-w-0 flex-col gap-5"
          onSubmit={(event) => void submit(event)}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={`${ids}-name`}>{t("webhooks.dialog.name")}</Label>
            <Input
              id={`${ids}-name`}
              required
              maxLength={80}
              autoComplete="off"
              placeholder={t("webhooks.dialog.name.placeholder")}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${ids}-address`}>
              {t("webhooks.dialog.address")}
            </Label>
            <Input
              id={`${ids}-address`}
              required={!webhook}
              maxLength={2000}
              autoComplete="off"
              spellCheck={false}
              inputMode="url"
              placeholder={t("webhooks.dialog.address.placeholder")}
              aria-describedby={`${ids}-address-hint`}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
            <p id={`${ids}-address-hint`} className={hint}>
              {webhook
                ? t("webhooks.dialog.address.kept", { host: webhook.host })
                : t("webhooks.dialog.address.hint")}
            </p>
          </div>

          <Group legend={t("webhooks.dialog.projects")}>
            <RadioGroup
              className="gap-2"
              aria-label={t("webhooks.dialog.projects")}
              value={all ? "all" : "some"}
              onValueChange={(value) => setAll(value === "all")}
            >
              <Choice value="all" label={t("webhooks.dialog.projects.all")} />
              <Choice value="some" label={t("webhooks.dialog.projects.some")} />
            </RadioGroup>
            {!all && (
              <div className="ml-6 grid gap-1.5">
                {projects.map((project) => (
                  <Tick
                    key={project.id}
                    checked={picked.includes(project.id)}
                    onChange={(checked) =>
                      setPicked((held) =>
                        checked
                          ? [...held, project.id]
                          : held.filter((id) => id !== project.id),
                      )
                    }
                  >
                    <span className="break-words">
                      {project.name}
                      {project.restricted && (
                        <span className="text-muted-foreground">
                          {" · "}
                          {t("webhooks.dialog.projects.restricted")}
                        </span>
                      )}
                    </span>
                  </Tick>
                ))}
              </div>
            )}
            {hasRestricted && (
              <p className={hint}>
                {t("webhooks.dialog.projects.restrictedNote")}
              </p>
            )}
          </Group>

          <Group legend={t("webhooks.dialog.events")}>
            {WEBHOOK_EVENTS.map((event) => {
              const isOn = events.includes(event);
              return (
                <div key={event} className="grid gap-1.5">
                  <Tick
                    checked={isOn}
                    onChange={(checked) =>
                      setEvents(
                        WEBHOOK_EVENTS.filter((one) =>
                          one === event ? checked : events.includes(one),
                        ),
                      )
                    }
                  >
                    {t(`webhooks.event.${event}`)}
                  </Tick>
                  {event === "STATUS_CHANGED" && isOn && (
                    <div className="ml-6">
                      <Tick checked={onlyDone} onChange={setOnlyDone}>
                        {t("webhooks.dialog.onlyDone")}
                      </Tick>
                    </div>
                  )}
                  {event === "COMMENTED" && isOn && (
                    <div className="ml-6">
                      <Tick checked={internal} onChange={setInternal}>
                        {t("webhooks.dialog.internal")}
                      </Tick>
                    </div>
                  )}
                </div>
              );
            })}
          </Group>

          <Group legend={t("webhooks.dialog.form")}>
            <RadioGroup
              aria-label={t("webhooks.dialog.form")}
              value={form}
              onValueChange={(value) => setForm(value as WebhookForm)}
            >
              <Choice
                value="CHAT"
                label={t("webhooks.form.chat")}
                hint={t("webhooks.dialog.form.chat.hint")}
              />
              <Choice
                value="JSON"
                label={t("webhooks.form.json")}
                hint={t("webhooks.dialog.form.json.hint")}
              />
            </RadioGroup>
          </Group>
          {form === "JSON" && (
            <div className="grid gap-1.5">
              <Label htmlFor={`${ids}-secret`}>
                {t("webhooks.dialog.secret")}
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
                {t("webhooks.dialog.secret.hint")}{" "}
                {webhook?.hasSecret && t("webhooks.dialog.secret.kept")}
              </p>
              {webhook?.hasSecret && (
                <Tick checked={dropSecret} onChange={setDropSecret}>
                  {t("webhooks.dialog.secret.remove")}
                </Tick>
              )}
            </div>
          )}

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
            <Button type="submit" disabled={busy}>
              {busy
                ? t("webhooks.dialog.saving")
                : t(webhook ? "webhooks.dialog.save" : "webhooks.dialog.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
