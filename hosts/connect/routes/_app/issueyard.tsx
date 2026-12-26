import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import {
  myAgentsHref,
  pairArrivalFromSearch,
} from "../../../../ui/lib/desktop-agents.js";
import { lastWorkspace } from "../../../../ui/lib/links.js";
import { mountAt, PACKAGE_MOUNT } from "../../../../ui/lib/mount.js";
import { ContentSkeleton } from "../../../../ui/shell/content-skeleton.js";
import { isLayoutUrl } from "../../../../ui/shell/layout-outlet.js";
import { Shell } from "../../../../ui/shell/shell.js";

mountAt(PACKAGE_MOUNT);

// The shell in a Connect that loads the package. Our own Connect's is
// ui/routes/_app.tsx, which replaces Connect's layout; a package can't offer
// that file, so here the shell is a layout under Connect's own, at
// `/issueyard`. Connect's sidebar is hidden on these pages, because the shell
// brings its own, and Connect lists the route in its sidebar as the way in.
//
// `/issueyard` itself is the last workspace opened on this device, else the
// first run, as `/` is in our own Connect (ui/routes/_app/index.tsx), and
// `/issueyard?pairAgent=` opens that workspace's Your agents with the code.
// It is a redirect here and not an index route, because Connect refuses two
// route files that serve one URL.
export const Route = createFileRoute("/_app/issueyard")({
  staticData: { sidebar: "hidden", nav: { label: "Issueyard", order: 50 } },
  beforeLoad: ({ context, location }) => {
    if (context.shell || !isLayoutUrl(location.pathname, PACKAGE_MOUNT)) return;
    const slug = lastWorkspace();
    const pair = pairArrivalFromSearch(location.search);
    if (slug && pair) throw redirect({ href: myAgentsHref(slug, pair) });
    if (slug)
      throw redirect({
        to: "/issueyard/$workspace",
        params: { workspace: slug },
      });
    throw redirect({ to: "/issueyard/onboarding" });
  },
  pendingComponent: ContentSkeleton,
  component: () => (
    <Shell>
      <Outlet />
    </Shell>
  ),
});
