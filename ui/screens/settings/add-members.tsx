import { Check, Link2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button.js";
import { Textarea } from "../../components/ui/textarea.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { AddedMember, IndexApi, IndexRole } from "../../lib/index-api.js";
import { ADD_MEMBERS_MAX, parseAddresses } from "../../lib/wallet-addresses.js";
import type { Role } from "../../lib/workspace.js";
import { t, type MessageKey } from "../../strings/index.js";
import { SettingsGroup } from "./layout.js";

const ROLE_LABEL: Record<Role, MessageKey> = {
  owner: "role.owner",
  admin: "role.admin",
  member: "role.member",
  guest: "role.guest",
};
const ROLE_HELP: Record<Role, MessageKey> = {
  owner: "invites.roles.owner",
  admin: "invites.roles.admin",
  member: "invites.roles.member",
  guest: "invites.roles.guest",
};

const list = (items: string[], type: "conjunction" | "disjunction") =>
  new Intl.ListFormat("en", { style: "long", type }).format(items);

/**
 * Settings → Members, "Add people": an owner or an admin gives wallet
 * addresses a role before their people have come (18 `addMembers`). They
 * appear under "added, not here yet" until they open the workspace.
 */
export function AddMembers(props: {
  api: IndexApi;
  workspaceId: string;
  /** The roles the caller may give, highest first. */
  roles: Role[];
  /** What the list calls an address that is already in it. */
  nameOf: (address: string) => string;
  /** The address people open the workspace at, to send them. */
  link?: string;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [role, setRole] = useState<Role>(
    props.roles.includes("member") ? "member" : props.roles[0],
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<{ rows: AddedMember[]; role: Role }>();
  const [copied, setCopied] = useState(false);
  const { addresses, wrong } = parseAddresses(text);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setDone(undefined);
    setCopied(false);
    if (wrong.length > 0)
      return setProblem(
        t("members.add.wrong", {
          count: wrong.length,
          list: wrong.length === 1 ? wrong[0] : list(wrong, "conjunction"),
        }),
      );
    if (addresses.length === 0) return setProblem(t("members.add.none"));
    if (addresses.length > ADD_MEMBERS_MAX)
      return setProblem(t("members.add.tooMany", { max: ADD_MEMBERS_MAX }));
    setProblem(undefined);
    setBusy(true);
    try {
      const rows = await props.api.addMembers({
        workspaceId: props.workspaceId,
        addresses,
        role: role.toUpperCase() as IndexRole,
      });
      setDone({ rows, role });
      setText("");
    } catch (error) {
      setProblem(
        errorSentence(
          errorCodeOf(
            error as { message?: string; code?: string; kind?: string },
          ),
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  const added = done?.rows.filter((row) => row.added) ?? [];
  const already = done?.rows.filter((row) => !row.added) ?? [];
  return (
    <SettingsGroup
      title={t("members.add.title")}
      description={t("members.add.description")}
    >
      <form
        noValidate
        className="flex flex-col gap-3 pt-2"
        onSubmit={(event) => void submit(event)}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-addresses`} className="text-sm">
            {t("members.add.addresses")}
          </label>
          <Textarea
            id={`${id}-addresses`}
            rows={3}
            value={text}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={t("members.add.addresses.placeholder")}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(event) => {
              setText(event.target.value);
              setProblem(undefined);
            }}
            className="min-h-20 font-mono break-all"
          />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-40 flex-1 flex-col gap-1.5">
            <label htmlFor={`${id}-role`} className="text-sm">
              {t("members.add.role")}
            </label>
            <select
              id={`${id}-role`}
              value={role}
              onChange={(event) => setRole(event.target.value as Role)}
              className="h-9 rounded-md border bg-background px-2 text-sm"
            >
              {props.roles.map((option) => (
                <option key={option} value={option}>
                  {t(ROLE_LABEL[option])}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" disabled={busy}>
            {busy
              ? t("members.add.working")
              : t("members.add.submit", { count: addresses.length })}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {`${t(ROLE_LABEL[role])}: ${t(ROLE_HELP[role])}`}
        </p>
        {problem && (
          <p
            id={`${id}-problem`}
            role="alert"
            className="text-xs break-words text-destructive-text"
          >
            {problem}
          </p>
        )}
        {done && (
          <div
            role="status"
            className="flex flex-col items-start gap-2 rounded-md bg-muted px-4 py-3 text-xs"
          >
            {added.length > 0 && (
              <p className="flex items-start gap-2">
                <Check aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {t("members.add.done", {
                  count: added.length,
                  role: t(ROLE_LABEL[done.role]),
                })}
              </p>
            )}
            {already.length > 0 && (
              <p>
                {t("members.add.already", {
                  count: already.length,
                  list: list(
                    already.map((row) => props.nameOf(row.address)),
                    "conjunction",
                  ),
                })}
              </p>
            )}
            {added.length > 0 && props.link && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(props.link!)
                    .then(() => setCopied(true))
                }
              >
                {copied ? <Check aria-hidden /> : <Link2 aria-hidden />}
                {copied ? t("members.add.copied") : t("members.add.copyLink")}
              </Button>
            )}
          </div>
        )}
      </form>
    </SettingsGroup>
  );
}

/** Why somebody below admin sees no form: the rule, their role, and whom to ask. */
export function MayNotAdd(props: { role: Role | null; ask: string[] }) {
  const sentences = [
    t("members.add.notAllowed"),
    props.role &&
      t("members.add.yourRole", { role: t(ROLE_LABEL[props.role]) }),
    props.ask.length > 0 &&
      t("members.add.ask", {
        names: list(props.ask.slice(0, 3), "disjunction"),
      }),
  ];
  return (
    <SettingsGroup title={t("members.add.title")}>
      <p role="note" className="rounded-md bg-muted px-4 py-2.5 text-xs">
        {sentences.filter(Boolean).join(" ")}
      </p>
    </SettingsGroup>
  );
}
