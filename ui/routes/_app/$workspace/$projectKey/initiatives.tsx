import { createFileRoute } from "@tanstack/react-router";
import { InitiativesCrumbs } from "../../../../shell/route-crumbs.js";
import { ProjectInitiativesRoute } from "../../../../screens/initiatives/route.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/initiatives",
)({
  staticData: { breadcrumb: InitiativesCrumbs },
  validateSearch: (search: Record<string, unknown>): { status?: string } =>
    typeof search.status === "string" ? { status: search.status } : {},
  component: () => (
    <ProjectInitiativesRoute projectKey={Route.useParams().projectKey} />
  ),
});
