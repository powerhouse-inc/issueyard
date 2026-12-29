import { createFileRoute } from "@tanstack/react-router";
import { CyclesCrumbs } from "../../../../../shell/route-crumbs.js";
import {
  CycleDetailRoute,
  parseCycleSearch,
} from "../../../../../screens/cycles/detail.js";
import { ProjectScope } from "../../../../../lib/workspace-context.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/cycles/$cycleId",
)({
  staticData: { breadcrumb: CyclesCrumbs },
  validateSearch: parseCycleSearch,
  component: CycleScreen,
});

function CycleScreen() {
  const { projectKey, cycleId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ProjectScope projectKey={projectKey}>
      <CycleDetailRoute
        cycleId={cycleId}
        tab={tab ?? "issues"}
        onTab={(next) =>
          void navigate({ search: { tab: next }, replace: true })
        }
      />
    </ProjectScope>
  );
}
