import { createFileRoute } from "@tanstack/react-router";
import { InitiativesCrumbs } from "../../../../shell/route-crumbs.js";
import { InitiativeRoute } from "../../../../screens/initiatives/route.js";

export const Route = createFileRoute(
  "/_app/$workspace/initiatives/$initiativeId",
)({
  staticData: { breadcrumb: InitiativesCrumbs },
  validateSearch: (search: Record<string, unknown>): { tab?: string } =>
    typeof search.tab === "string" ? { tab: search.tab } : {},
  component: () => (
    <InitiativeRoute initiativeId={Route.useParams().initiativeId} />
  ),
});
