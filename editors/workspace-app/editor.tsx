/**
 * The drive editor is the Issueyard app. A drive names it as its preferred
 * editor, and Connect shows the app in the drive's page. The drive is one
 * workspace with any number of projects, on a Switchboard or only in this
 * browser.
 */
import {
  ambientRenownTokenProvider,
  useRelationalDb,
  useSetPHAppConfig,
  useUser,
} from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { RouterProvider } from "@tanstack/react-router";
import type { EditorProps } from "document-model";
import { useContext, useEffect, useMemo, useState } from "react";
import { Failure } from "../../ui/components/failure.js";
import { PicturesProvider } from "../../ui/components/person-picture.js";
import { Button } from "../../ui/components/ui/button.js";
import { DriveClientProvider } from "../../ui/lib/drive-client.js";
import {
  isRefusal,
  useDriveRefused,
  useRememberDriveSwitchboard,
} from "../../ui/lib/drive-refusal.js";
import { useDriveSwitchboard } from "../../ui/lib/drive-switchboard.js";
import { graphqlIndexApi, type IndexApi } from "../../ui/lib/index-api.js";
import { IndexGraphqlProvider } from "../../ui/lib/index-graphql.js";
import { localIndex } from "./local-index-api.js";
import { embedApp } from "../../ui/lib/mount.js";
import {
  IndexApiContext,
  IndexApiProvider,
} from "../../ui/lib/use-index-api.js";
import { useOpenDrive } from "../../ui/lib/use-open-drive.js";
import {
  filesOfType,
  notifyDriveChanged,
  useDriveFiles,
  WORKSPACE_TYPE,
} from "../../ui/lib/workspace.js";
import { completeDrive } from "../../ui/lib/missed-changes.js";
import { ContentSkeleton } from "../../ui/shell/content-skeleton.js";
import { EmptyState } from "../../ui/shell/empty-state.js";
import { t } from "../../ui/strings/index.js";
import { editorConfig } from "./config.js";
import { createWorkspaceRouter } from "./router.js";

/** Editor component for the app */
export default function Editor(props: EditorProps) {
  useSetPHAppConfig(editorConfig);
  // Connect renders a drive app for a drive it has loaded.
  const { id, slug } = props.document!.header;
  return <Drive key={id} driveId={id} slug={slug || id} />;
}

/** The app over the drive's index: its Switchboard's, or this browser's own. */
export function Drive(props: { driveId: string; slug: string }) {
  const provided = useContext(IndexApiContext);
  const server = useDriveSwitchboard(props.driveId);
  return (
    // The package's classes apply only inside .iy-app (scripts/package-style.ts).
    <div className="iy-app">
      {provided ? (
        <OpenedDrive {...props} api={provided} />
      ) : server ? (
        <OnServer {...props} server={server} />
      ) : (
        <WithoutServer {...props} />
      )}
    </div>
  );
}

type DriveProps = { driveId: string; slug: string };

function OnServer(props: DriveProps & { server: string }) {
  const { server } = props;
  useRememberDriveSwitchboard(props.driveId, server);
  useEffect(() => completeDrive(props.driveId), [props.driveId]);
  const api = useMemo(
    () =>
      graphqlIndexApi({ origin: server, token: ambientRenownTokenProvider }),
    [server],
  );
  return (
    <DriveClientProvider server={server} api={api}>
      <OpenedDrive {...props} api={api} />
    </DriveClientProvider>
  );
}

/** A drive that is only in this browser, or whose Switchboard refused it. */
function WithoutServer(props: DriveProps) {
  return useDriveRefused(props.driveId) ? (
    <NoAccess />
  ) : (
    <InBrowser {...props} />
  );
}

/**
 * Somebody who was removed still has this browser's copy of the drive, and
 * the app stays closed over it. Connect asks for the drive again only when
 * the page loads, so trying again loads it.
 */
function NoAccess() {
  return (
    <EmptyState
      art="empty"
      title={t("embedded.drive.noAccess.title")}
      description={t("embedded.drive.noAccess.body")}
      action={
        <Button onClick={() => window.location.reload()}>
          {t("onboarding.retry")}
        </Button>
      }
    />
  );
}

function InBrowser(props: DriveProps) {
  const { db } = useRelationalDb();
  const address = useUser()?.address;
  const local = useMemo(
    () => (db && address ? localIndex({ db: db, address }) : undefined),
    [db, address],
  );
  const opened = <OpenedDrive {...props} api={local?.api} />;
  return local ? (
    <IndexGraphqlProvider send={local.graphql}>{opened}</IndexGraphqlProvider>
  ) : (
    opened
  );
}

/** How long a workspace that is already here waits for its Switchboard. */
const OPENING_WAIT_MS = 3000;

/** Opens the drive's workspace, set up on the first visit, and shows the app. */
function OpenedDrive(
  props: DriveProps & { api: IndexApi | undefined; server?: string },
) {
  const files = useDriveFiles(props.driveId);
  const opening = useOpenDrive(props.driveId, props.api);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), OPENING_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const isWorkspace =
    files !== undefined && filesOfType(files, WORKSPACE_TYPE).length > 0;
  // The Switchboard made the workspace just now, or let the person in: what it
  // answered before that is out of date.
  const isNew = opening.step === "open" && files !== undefined && !isWorkspace;
  useEffect(() => {
    if (isNew) notifyDriveChanged(props.driveId);
  }, [isNew, props.driveId]);

  if (opening.step === "signed-out")
    return (
      <EmptyState
        art="empty"
        title={t("embedded.drive.signIn.title")}
        description={t("embedded.drive.signIn.body")}
        action={
          <Button onClick={opening.signIn}>{t("onboarding.signIn")}</Button>
        }
      />
    );
  const refused = opening.step === "failed" && isRefusal(opening.error);
  if (isWorkspace && refused) return <NoAccess />;
  // A workspace can be here before its Switchboard knows the person: they
  // come for the first time, or were added again. Until it does it answers
  // them nothing, so the app waits for it, but not long: it also opens when
  // the Switchboard is slow or can't be reached.
  if (isWorkspace && opening.step === "opening" && !late)
    return <ContentSkeleton />;
  if (isWorkspace && props.api)
    return (
      <IndexApiProvider api={props.api}>
        <App {...props} />
      </IndexApiProvider>
    );
  if (opening.step !== "failed") return <ContentSkeleton />;
  const { error, retry } = opening;
  if (refused)
    return (
      <EmptyState
        art="empty"
        title={t("embedded.drive.readOnly.title")}
        description={t("embedded.drive.readOnly.body")}
      />
    );
  return (
    <div className="p-6">
      <Failure
        size="page"
        title={t("embedded.drive.failed.title")}
        text={t("embedded.drive.failed.body")}
        details={[
          [
            t("failure.error"),
            error instanceof Error ? error.message : String(error),
          ],
          [t("embedded.drive.failed.drive"), props.driveId],
        ]}
        action={<Button onClick={retry}>{t("onboarding.retry")}</Button>}
      />
    </div>
  );
}

function App(props: DriveProps & { server?: string }) {
  const { driveId, slug, server } = props;
  const [router, setRouter] =
    useState<ReturnType<typeof createWorkspaceRouter>>();
  // The router listens to the browser's history from here until the drive is
  // left, so it is made in the effect that also ends it.
  useEffect(() => {
    embedApp(server);
    const made = createWorkspaceRouter(driveId, slug);
    // oxlint-disable-next-line react/set-state-in-effect -- the router is the external system
    setRouter(made);
    return () => made.history.destroy();
  }, [driveId, slug, server]);
  if (!router) return <ContentSkeleton />;
  // The app positions its sidebar against the window. A transform makes this
  // box the window for it, so it stays beside Connect's own sidebar.
  return (
    <div className="h-full w-full transform-[translateZ(0)] overflow-hidden">
      <PicturesProvider>
        <RouterProvider router={router} />
      </PicturesProvider>
    </div>
  );
}
