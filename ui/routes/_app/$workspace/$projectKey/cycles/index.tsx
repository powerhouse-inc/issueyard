import { createFileRoute } from "@tanstack/react-router";
import { CyclesCrumbs } from "../../../../../shell/route-crumbs.js";
import { CyclesRoute } from "../../../../../screens/cycles/list.js";
import { ProjectScope } from "../../../../../lib/workspace-context.js";

export const Route = createFileRoute("/_app/$workspace/$projectKey/cycles/")({
  staticData: { breadcrumb: CyclesCrumbs },
  component: CyclesScreen,
});

function CyclesScreen() {
  const { projectKey } = Route.useParams();
  return (
    <ProjectScope projectKey={projectKey}>
      <CyclesRoute />
    </ProjectScope>
  );
}
