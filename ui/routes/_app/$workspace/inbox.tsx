import { createFileRoute } from "@tanstack/react-router";
import {
  InboxRoute,
  validateInboxSearch,
} from "../../../screens/inbox/route.js";
import { InboxCrumbs } from "../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/inbox")({
  staticData: { breadcrumb: InboxCrumbs },
  validateSearch: validateInboxSearch,
  component: InboxRoute,
});
