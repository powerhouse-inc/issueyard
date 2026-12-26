/**
 * The drive app of a workspace drive (17 "Repository layout"): every
 * workspace drive names it as its `preferredEditor`, so a Connect that isn't
 * ours opens the drive in it. The workspace's screens are the routes the
 * package offers under `/issueyard` (hosts/connect/routes/), because a drive
 * app has no routes below the drive's page. So the app sends a workspace
 * drive there, and shows Connect's own listing for an open document, for a
 * drive that holds no workspace, and in a Connect without those routes.
 */
import { useSetPHAppConfig } from "@powerhousedao/reactor-browser";
import { connectRoutesSettled } from "@powerhousedao/connect-core/router";
import { useRouter } from "@tanstack/react-router";
import type { EditorProps } from "document-model";
import { useEffect, useState } from "react";
import { Button } from "../../ui/components/ui/button.js";
import { PACKAGE_MOUNT } from "../../ui/lib/mount.js";
import {
  filesOfType,
  useDriveFiles,
  WORKSPACE_TYPE,
} from "../../ui/lib/workspace.js";
import { EmptyState } from "../../ui/shell/empty-state.js";
import { t } from "../../ui/strings/index.js";
import { DriveExplorer } from "./components/DriveExplorer.js";
import { editorConfig } from "./config.js";

/** The offered `$workspace` layout route, present once Connect has loaded the package's routes. */
const WORKSPACE_ROUTE = `/_app${PACKAGE_MOUNT}/$workspace`;

/**
 * Whether this Connect serves the workspace routes: undefined while it still
 * loads the routes of its packages, which arrive after their editors.
 */
function useOfferedRoutes(): boolean | undefined {
  const router = useRouter();
  const present = () => WORKSPACE_ROUTE in router.routesById;
  const [offered, setOffered] = useState<boolean | undefined>(
    () => present() || undefined,
  );
  useEffect(() => {
    if (offered !== undefined) return;
    let current = true;
    void connectRoutesSettled().then(() => current && setOffered(present()));
    return () => {
      current = false;
    };
  });
  return offered;
}

/** Editor component for the app */
export default function Editor(props: EditorProps) {
  useSetPHAppConfig(editorConfig);
  const router = useRouter();
  const offered = useOfferedRoutes();
  // Connect renders a drive app for a drive it has loaded.
  const { id, slug } = props.document!.header;
  const files = useDriveFiles(id);
  const isWorkspace =
    files !== undefined && filesOfType(files, WORKSPACE_TYPE).length > 0;
  const documentOpen = !!props.children;
  const leave = offered === true && isWorkspace && !documentOpen;
  const href = `${PACKAGE_MOUNT}/${encodeURIComponent(slug || id)}`;
  useEffect(() => {
    if (leave) void router.navigate({ href, replace: true });
  }, [leave, href, router]);

  // Nothing while the routes or the listing are on their way, so a workspace
  // drive doesn't flash Connect's listing or the empty state first.
  if (leave || offered === undefined) return null;
  if (!offered || documentOpen || isWorkspace)
    return (
      <div className="bg-background p-6">
        <DriveExplorer {...props} />
      </div>
    );
  if (files === undefined) return null;
  return (
    <EmptyState
      art="empty"
      title={t("embedded.drive.empty.title")}
      description={t("embedded.drive.empty.body")}
      action={
        <Button onClick={() => void router.navigate({ href: PACKAGE_MOUNT })}>
          {t("embedded.drive.empty.action")}
        </Button>
      }
    />
  );
}
