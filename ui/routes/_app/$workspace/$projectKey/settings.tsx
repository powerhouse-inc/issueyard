import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { paths } from "../../../../lib/links.js";
import { isLayoutUrl } from "../../../../shell/layout-outlet.js";

export const Route = createFileRoute("/_app/$workspace/$projectKey/settings")({
  beforeLoad: ({ location, params }) => {
    if (
      isLayoutUrl(
        location.pathname,
        `${paths.workspace(params.workspace)}/${params.projectKey}/settings`,
      )
    ) {
      throw redirect({
        to: "/$workspace/$projectKey/settings/general",
        params,
      });
    }
  },
  component: Outlet,
});
