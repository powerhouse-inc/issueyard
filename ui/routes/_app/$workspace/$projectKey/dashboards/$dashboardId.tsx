import { createFileRoute } from "@tanstack/react-router";
import { DashboardsCrumbs } from "../../../../../shell/route-crumbs.js";
import { DashboardsPage } from "../../../../../screens/dashboards/page.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/dashboards/$dashboardId",
)({
  staticData: { breadcrumb: DashboardsCrumbs },
  component: ProjectDashboard,
});

function ProjectDashboard() {
  const { projectKey, dashboardId } = Route.useParams();
  return <DashboardsPage projectKey={projectKey} dashboardId={dashboardId} />;
}
