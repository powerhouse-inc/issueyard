import { pushSupport } from "@powerhousedao/reactor-browser";
import { useIndexGraphql } from "../../lib/index-graphql.js";
import { INBOX_OPERATIONS } from "../inbox/operations.js";
import { refreshPush, togglePush } from "../inbox/push.js";
import { useEffect, useState } from "react";
import { Switch } from "../../components/ui/switch.js";
import { useAccountPreferences } from "../../lib/account.js";
import { AppLink, paths } from "../../lib/links.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { tell } from "../../lib/tell.js";
import { t } from "../../strings/index.js";
import { NOTIFICATION_TYPE_KEYS } from "../inbox/types.js";
import {
  askPermission,
  DEFAULT_TYPES,
  deviceEnabled,
  nativeNotifications,
  permission,
  setDeviceEnabled,
} from "../inbox/desktop.js";
import type { NotificationType } from "../inbox/api.js";
import { SettingsGroup, SettingsPage, SettingsRow } from "./layout.js";

/**
 * Account → Notifications (11 "Desktop notifications"): this computer's
 * switch, the per-type toggles that follow the account, and where each
 * workspace's auto-watch is.
 */
export function AccountNotifications() {
  const { preferences, set } = useAccountPreferences();
  const workspace = useOptionalWorkspace();
  const [on, setOn] = useState(deviceEnabled());
  const [perm, setPerm] = useState(permission());
  const chosen = (preferences["notifications.desktop.types"] as
    | NotificationType[]
    | undefined) ?? [...DEFAULT_TYPES];
  const turn = async (next: boolean) => {
    if (!next) {
      setDeviceEnabled(false);
      setOn(false);
      return;
    }
    const result = perm === "granted" ? "granted" : await askPermission();
    setPerm(result);
    setDeviceEnabled(result === "granted");
    setOn(result === "granted");
  };
  return (
    <SettingsPage
      title={t("settings.notifications")}
      description={t("settings.notifications.description")}
      scope="account"
    >
      <SettingsGroup title={t("settings.desktop.device.title")} scope="device">
        <SettingsRow
          label={t("settings.desktop.device")}
          description={t(
            nativeNotifications()
              ? "settings.desktop.device.descriptionApp"
              : "settings.desktop.device.description",
          )}
        >
          <Switch
            aria-label={t("settings.desktop.device")}
            checked={on && perm === "granted"}
            disabled={perm === "denied" || perm === "unsupported"}
            onCheckedChange={(next) => void turn(next)}
          />
        </SettingsRow>
        {workspace &&
          !nativeNotifications() &&
          pushSupport() !== "unsupported" && (
            <PushSwitch
              key={workspace.workspace.header.id + workspace.me}
              slug={workspace.slug}
              workspaceId={workspace.workspace.header.id}
            />
          )}
        {perm === "denied" && (
          <p role="note" className="text-sm text-muted-foreground">
            {t("settings.desktop.blocked")}
          </p>
        )}
        {perm === "unsupported" && (
          <p role="note" className="text-sm text-muted-foreground">
            {t("settings.desktop.unsupported")}
          </p>
        )}
      </SettingsGroup>
      <SettingsGroup
        title={t("settings.desktop.types")}
        description={t("settings.desktop.types.description")}
      >
        {NOTIFICATION_TYPE_KEYS.map((type) => (
          <SettingsRow key={type} label={t(`notification.type.${type}`)}>
            <Switch
              aria-label={t(`notification.type.${type}`)}
              checked={chosen.includes(type)}
              onCheckedChange={(next) =>
                void set(
                  "notifications.desktop.types",
                  next ? [...chosen, type] : chosen.filter((x) => x !== type),
                )
              }
            />
          </SettingsRow>
        ))}
      </SettingsGroup>
      {workspace && (
        <p className="text-xs text-muted-foreground">
          {t("settings.notifications.autoWatch.elsewhere")}{" "}
          <AppLink
            href={paths.workspaceSettings(workspace.slug, "profile")}
            className="text-foreground underline-offset-4 hover:underline"
          >
            {t("settings.notifications.autoWatch.link", {
              name: workspace.workspace.state.global.name,
            })}
          </AppLink>
        </p>
      )}
    </SettingsPage>
  );
}

function PushSwitch({
  workspaceId,
  slug,
}: {
  workspaceId: string;
  slug: string;
}) {
  const send = useIndexGraphql();
  const [key, setKey] = useState("");
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const support = pushSupport();
  useEffect(() => {
    if (!send || support !== "ready") return;
    let live = true;
    setBusy(true);
    void (async () => {
      const { issueyardPushKey: key } = await send<{
        issueyardPushKey: string;
      }>(INBOX_OPERATIONS.issueyardPushKey, { workspaceId });
      if (!live) return;
      setKey(key);
      const enabled = await refreshPush(send, workspaceId, slug, key);
      if (live) setOn(enabled);
    })()
      .catch((error: unknown) => {
        tell(error);
        if (live) setError(true);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [workspaceId, slug, send, support]);
  const toggle = async (next: boolean) => {
    if (!key || !send) return;
    setBusy(true);
    setError(false);
    try {
      await togglePush(send, workspaceId, slug, key, next);
      setOn(next);
    } catch (error) {
      tell(error);
      setError(true);
      setOn(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsRow
      label={t("settings.push.device")}
      description={t(
        error
          ? "settings.push.error"
          : support === "install-first"
            ? "settings.push.install"
            : "settings.push.detail",
      )}
    >
      <Switch
        aria-label={t("settings.push.device")}
        checked={on}
        disabled={!key || busy || support !== "ready"}
        onCheckedChange={(next) => void toggle(next)}
      />
    </SettingsRow>
  );
}
