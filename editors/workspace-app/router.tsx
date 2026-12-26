/**
 * The Issueyard app inside the drive editor: the pages of `ui/routes/` on a
 * router of their own, for the one drive the editor shows. Connect's router
 * stops at the drive's page, so the app keeps its place after the `#`:
 * `/d/web-team#/web-team/WEB`.
 */
import { Route as Workspace } from "../../ui/routes/_app/$workspace.js";
import { Route as WorkspaceProjectKey } from "../../ui/routes/_app/$workspace/$projectKey.js";
import { Route as WorkspaceProjectKeyCyclesCycleId } from "../../ui/routes/_app/$workspace/$projectKey/cycles/$cycleId.js";
import { Route as WorkspaceProjectKeyCyclesIndex } from "../../ui/routes/_app/$workspace/$projectKey/cycles/index.js";
import { Route as WorkspaceProjectKeyDashboardsDashboardId } from "../../ui/routes/_app/$workspace/$projectKey/dashboards/$dashboardId.js";
import { Route as WorkspaceProjectKeyDashboardsIndex } from "../../ui/routes/_app/$workspace/$projectKey/dashboards/index.js";
import { Route as WorkspaceProjectKeyDashboardsOverview } from "../../ui/routes/_app/$workspace/$projectKey/dashboards/overview.js";
import { Route as WorkspaceProjectKeyInitiatives } from "../../ui/routes/_app/$workspace/$projectKey/initiatives.js";
import { Route as WorkspaceProjectKeySettings } from "../../ui/routes/_app/$workspace/$projectKey/settings.js";
import { Route as WorkspaceProjectKeySettingsAutomation } from "../../ui/routes/_app/$workspace/$projectKey/settings/automation.js";
import { Route as WorkspaceProjectKeySettingsFeatures } from "../../ui/routes/_app/$workspace/$projectKey/settings/features.js";
import { Route as WorkspaceProjectKeySettingsGeneral } from "../../ui/routes/_app/$workspace/$projectKey/settings/general.js";
import { Route as WorkspaceProjectKeySettingsLabels } from "../../ui/routes/_app/$workspace/$projectKey/settings/labels.js";
import { Route as WorkspaceProjectKeySettingsRepositories } from "../../ui/routes/_app/$workspace/$projectKey/settings/repositories.js";
import { Route as WorkspaceProjectKeySettingsStatuses } from "../../ui/routes/_app/$workspace/$projectKey/settings/statuses.js";
import { Route as WorkspaceProjectKeyViewViewId } from "../../ui/routes/_app/$workspace/$projectKey/view/$viewId.js";
import { Route as WorkspaceAllIndex } from "../../ui/routes/_app/$workspace/all/index.js";
import { Route as WorkspaceAllViewViewId } from "../../ui/routes/_app/$workspace/all/view/$viewId.js";
import { Route as WorkspaceDashboardsDashboardId } from "../../ui/routes/_app/$workspace/dashboards/$dashboardId.js";
import { Route as WorkspaceDashboardsIndex } from "../../ui/routes/_app/$workspace/dashboards/index.js";
import { Route as WorkspaceDashboardsOverview } from "../../ui/routes/_app/$workspace/dashboards/overview.js";
import { Route as WorkspaceInbox } from "../../ui/routes/_app/$workspace/inbox.js";
import { Route as WorkspaceInitiativesInitiativeId } from "../../ui/routes/_app/$workspace/initiatives/$initiativeId.js";
import { Route as WorkspaceInitiativesIndex } from "../../ui/routes/_app/$workspace/initiatives/index.js";
import { Route as WorkspaceIssueIssueKeyIndex } from "../../ui/routes/_app/$workspace/issue/$issueKey/index.js";
import { Route as WorkspaceIssueIssueKeyPlansPlanNumber } from "../../ui/routes/_app/$workspace/issue/$issueKey/plans/$planNumber.js";
import { Route as WorkspaceMy } from "../../ui/routes/_app/$workspace/my.js";
import { Route as WorkspaceSettings } from "../../ui/routes/_app/$workspace/settings.js";
import { Route as WorkspaceSettingsAbout } from "../../ui/routes/_app/$workspace/settings/about.js";
import { Route as WorkspaceSettingsAgents } from "../../ui/routes/_app/$workspace/settings/agents.js";
import { Route as WorkspaceSettingsAppearance } from "../../ui/routes/_app/$workspace/settings/appearance.js";
import { Route as WorkspaceSettingsBackup } from "../../ui/routes/_app/$workspace/settings/backup.js";
import { Route as WorkspaceSettingsDesktopNotifications } from "../../ui/routes/_app/$workspace/settings/desktop-notifications.js";
import { Route as WorkspaceSettingsDevices } from "../../ui/routes/_app/$workspace/settings/devices.js";
import { Route as WorkspaceSettingsGeneral } from "../../ui/routes/_app/$workspace/settings/general.js";
import { Route as WorkspaceSettingsGithub } from "../../ui/routes/_app/$workspace/settings/github.js";
import { Route as WorkspaceSettingsHome } from "../../ui/routes/_app/$workspace/settings/home.js";
import { Route as WorkspaceSettingsInvites } from "../../ui/routes/_app/$workspace/settings/invites.js";
import { Route as WorkspaceSettingsMembers } from "../../ui/routes/_app/$workspace/settings/members.js";
import { Route as WorkspaceSettingsMyAgents } from "../../ui/routes/_app/$workspace/settings/my-agents.js";
import { Route as WorkspaceSettingsNotifications } from "../../ui/routes/_app/$workspace/settings/notifications.js";
import { Route as WorkspaceSettingsPreferences } from "../../ui/routes/_app/$workspace/settings/preferences.js";
import { Route as WorkspaceSettingsProfile } from "../../ui/routes/_app/$workspace/settings/profile.js";
import { Route as WorkspaceSettingsProjects } from "../../ui/routes/_app/$workspace/settings/projects.js";
import { Route as FileFileId } from "../../ui/routes/_app/file/$fileId.js";
import {
  type AnyRoute,
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { SignInNoticeProvider } from "../../ui/lib/sign-in-notice.js";
import { ContentSkeleton } from "../../ui/shell/content-skeleton.js";
import { NotFound } from "../../ui/shell/not-found.js";
import { Shell } from "../../ui/shell/shell.js";

/** Places a page of `ui/routes/` in the tree, as the generated route tree does. */
function at(
  route: AnyRoute,
  parent: AnyRoute,
  path: string,
  children: AnyRoute[] = [],
): AnyRoute {
  route.update({ id: path, path, getParentRoute: () => parent } as never);
  return children.length > 0 ? route.addChildren(children) : route;
}

/** The app's place in the browser's history: what follows the `#`. */
function hashHistory() {
  const { location, history } = window;
  // A link to another page of the drive, or an edited address, makes an entry
  // without the state both routers keep in each, and they fail on it. This
  // runs before their own listeners and gives it one.
  let index = 0;
  const adopt = () => {
    const state = history.state as { __TSR_index?: number } | null;
    if (typeof state?.__TSR_index === "number") index = state.__TSR_index;
    else
      History.prototype.replaceState.call(
        history,
        { ...state, __TSR_index: index + 1, key: crypto.randomUUID() },
        "",
      );
  };
  window.addEventListener("popstate", adopt, { capture: true });
  const hash = createBrowserHistory({
    parseLocation: () => {
      const href = location.hash.slice(1) || "/";
      const { pathname, search, hash: anchor } = new URL(href, location.origin);
      return {
        href,
        pathname,
        search,
        hash: anchor,
        state: history.state as never,
      };
    },
    createHref: (href: string) =>
      `${location.pathname}${location.search}#${href}`,
  });
  const { destroy } = hash;
  hash.destroy = () => {
    window.removeEventListener("popstate", adopt, { capture: true });
    destroy();
  };
  return hash;
}

/** A router over the pages of one drive's workspace. */
export function createWorkspaceRouter(driveId: string, slug: string) {
  const root = createRootRoute({ component: Outlet });
  const Layout = createRoute({
    getParentRoute: () => root,
    id: "_app",
    component: () => (
      <SignInNoticeProvider>
        <Shell>
          <Outlet />
        </Shell>
      </SignInNoticeProvider>
    ),
  });
  const home = createRoute({
    getParentRoute: () => Layout,
    path: "/",
    beforeLoad: () => {
      throw redirect({ href: `/${encodeURIComponent(slug)}`, replace: true });
    },
  });
  // The editor has the drive already, so the page doesn't look it up.
  Workspace.update({ loader: () => ({ driveId }) } as never);
  const tree = root.addChildren([
    Layout.addChildren([
      home,
      at(Workspace, Layout, "/$workspace", [
        at(WorkspaceProjectKey, Workspace, "/$projectKey", [
          at(
            WorkspaceProjectKeyCyclesCycleId,
            WorkspaceProjectKey,
            "/cycles/$cycleId",
          ),
          at(WorkspaceProjectKeyCyclesIndex, WorkspaceProjectKey, "/cycles/"),
          at(
            WorkspaceProjectKeyDashboardsDashboardId,
            WorkspaceProjectKey,
            "/dashboards/$dashboardId",
          ),
          at(
            WorkspaceProjectKeyDashboardsIndex,
            WorkspaceProjectKey,
            "/dashboards/",
          ),
          at(
            WorkspaceProjectKeyDashboardsOverview,
            WorkspaceProjectKey,
            "/dashboards/overview",
          ),
          at(
            WorkspaceProjectKeyInitiatives,
            WorkspaceProjectKey,
            "/initiatives",
          ),
          at(WorkspaceProjectKeySettings, WorkspaceProjectKey, "/settings", [
            at(
              WorkspaceProjectKeySettingsAutomation,
              WorkspaceProjectKeySettings,
              "/automation",
            ),
            at(
              WorkspaceProjectKeySettingsFeatures,
              WorkspaceProjectKeySettings,
              "/features",
            ),
            at(
              WorkspaceProjectKeySettingsGeneral,
              WorkspaceProjectKeySettings,
              "/general",
            ),
            at(
              WorkspaceProjectKeySettingsLabels,
              WorkspaceProjectKeySettings,
              "/labels",
            ),
            at(
              WorkspaceProjectKeySettingsRepositories,
              WorkspaceProjectKeySettings,
              "/repositories",
            ),
            at(
              WorkspaceProjectKeySettingsStatuses,
              WorkspaceProjectKeySettings,
              "/statuses",
            ),
          ]),
          at(
            WorkspaceProjectKeyViewViewId,
            WorkspaceProjectKey,
            "/view/$viewId",
          ),
        ]),
        at(WorkspaceAllIndex, Workspace, "/all/"),
        at(WorkspaceAllViewViewId, Workspace, "/all/view/$viewId"),
        at(
          WorkspaceDashboardsDashboardId,
          Workspace,
          "/dashboards/$dashboardId",
        ),
        at(WorkspaceDashboardsIndex, Workspace, "/dashboards/"),
        at(WorkspaceDashboardsOverview, Workspace, "/dashboards/overview"),
        at(WorkspaceInbox, Workspace, "/inbox"),
        at(
          WorkspaceInitiativesInitiativeId,
          Workspace,
          "/initiatives/$initiativeId",
        ),
        at(WorkspaceInitiativesIndex, Workspace, "/initiatives/"),
        at(WorkspaceIssueIssueKeyIndex, Workspace, "/issue/$issueKey/"),
        at(
          WorkspaceIssueIssueKeyPlansPlanNumber,
          Workspace,
          "/issue/$issueKey/plans/$planNumber",
        ),
        at(WorkspaceMy, Workspace, "/my"),
        at(WorkspaceSettings, Workspace, "/settings", [
          at(WorkspaceSettingsAbout, WorkspaceSettings, "/about"),
          at(WorkspaceSettingsAgents, WorkspaceSettings, "/agents"),
          at(WorkspaceSettingsAppearance, WorkspaceSettings, "/appearance"),
          at(WorkspaceSettingsBackup, WorkspaceSettings, "/backup"),
          at(
            WorkspaceSettingsDesktopNotifications,
            WorkspaceSettings,
            "/desktop-notifications",
          ),
          at(WorkspaceSettingsDevices, WorkspaceSettings, "/devices"),
          at(WorkspaceSettingsGeneral, WorkspaceSettings, "/general"),
          at(WorkspaceSettingsGithub, WorkspaceSettings, "/github"),
          at(WorkspaceSettingsHome, WorkspaceSettings, "/home"),
          at(WorkspaceSettingsInvites, WorkspaceSettings, "/invites"),
          at(WorkspaceSettingsMembers, WorkspaceSettings, "/members"),
          at(WorkspaceSettingsMyAgents, WorkspaceSettings, "/my-agents"),
          at(
            WorkspaceSettingsNotifications,
            WorkspaceSettings,
            "/notifications",
          ),
          at(WorkspaceSettingsPreferences, WorkspaceSettings, "/preferences"),
          at(WorkspaceSettingsProfile, WorkspaceSettings, "/profile"),
          at(WorkspaceSettingsProjects, WorkspaceSettings, "/projects"),
        ]),
      ]),
      at(FileFileId, Layout, "/file/$fileId"),
    ]),
  ]);
  return createRouter({
    routeTree: tree,
    history: hashHistory(),
    defaultPendingComponent: ContentSkeleton,
    defaultNotFoundComponent: NotFound,
  });
}
