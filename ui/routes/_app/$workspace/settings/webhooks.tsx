import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../lib/workspace-context.js";
import { WorkspaceWebhooksRoute } from "../../../../screens/settings/workspace-webhooks.js";
import { ScreenPlaceholder } from "../../../../shell/screen-placeholder.js";
import { workspaceSettingsCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/settings/webhooks")({
  staticData: { breadcrumb: workspaceSettingsCrumbs("webhooks") },
  component: SettingsPage,
});

function SettingsPage() {
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="settings.webhooks" />;
  return <WorkspaceWebhooksRoute />;
}
