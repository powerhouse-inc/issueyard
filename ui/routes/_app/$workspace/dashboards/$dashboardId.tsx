import { createFileRoute } from "@tanstack/react-router";
import { DashboardsCrumbs } from "../../../../shell/route-crumbs.js";
import { DashboardsPage } from "../../../../screens/dashboards/page.js";

export const Route = createFileRoute(
  "/_app/$workspace/dashboards/$dashboardId",
)({
  staticData: { breadcrumb: DashboardsCrumbs },
  component: DashboardRoute,
});

function DashboardRoute() {
  const { dashboardId } = Route.useParams();
  return <DashboardsPage dashboardId={dashboardId} />;
}
