import { createFileRoute } from "@tanstack/react-router";
import { DashboardsCrumbs } from "../../../../../shell/route-crumbs.js";
import { DashboardsPage } from "../../../../../screens/dashboards/page.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/dashboards/overview",
)({
  staticData: { breadcrumb: DashboardsCrumbs },
  component: ProjectOverview,
});

function ProjectOverview() {
  const { projectKey } = Route.useParams();
  return <DashboardsPage projectKey={projectKey} dashboardId="overview" />;
}
