import { createFileRoute } from "@tanstack/react-router";
import { DashboardsCrumbs } from "../../../../shell/route-crumbs.js";
import { DashboardsPage } from "../../../../screens/dashboards/page.js";

export const Route = createFileRoute("/_app/$workspace/dashboards/overview")({
  staticData: { breadcrumb: DashboardsCrumbs },
  component: () => <DashboardsPage dashboardId="overview" />,
});
