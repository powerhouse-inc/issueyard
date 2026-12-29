import { createFileRoute } from "@tanstack/react-router";
import { DashboardsCrumbs } from "../../../../shell/route-crumbs.js";
import { DashboardsIndex } from "../../../../screens/dashboards/page.js";

export const Route = createFileRoute("/_app/$workspace/dashboards/")({
  staticData: { breadcrumb: DashboardsCrumbs },
  component: () => <DashboardsIndex />,
});
