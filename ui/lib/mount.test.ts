// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { myAgentsHref } from "./desktop-agents.js";
import { chooseHome } from "./home-store.js";
import { paths, routeTo } from "./links.js";
import {
  appPath,
  isEmbedded,
  mountAt,
  mounted,
  mountPath,
  PACKAGE_MOUNT,
  workspaceRouteId,
} from "./mount.js";
import { switchboardOrigin } from "./use-index-api.js";
import { localSwitchboardOrigin } from "./first-run.js";

afterEach(() => {
  mountAt("");
  chooseHome(undefined);
});

describe("the mount point", () => {
  it("is the root in our own Connect", () => {
    expect(mountPath()).toBe("");
    expect(isEmbedded()).toBe(false);
    expect(workspaceRouteId()).toBe("/_app/$workspace");
    expect(mounted("/acme/IY")).toBe("/acme/IY");
    expect(appPath("/acme/IY")).toBe("/acme/IY");
    expect(paths.home()).toBe("/");
    expect(paths.onboarding()).toBe("/onboarding");
    expect(paths.workspace("acme")).toBe("/acme");
    expect(paths.issue("acme", "IY-7")).toBe("/acme/issue/IY-7");
    expect(routeTo("/$workspace/inbox")).toBe("/$workspace/inbox");
  });

  it("puts every path under /issueyard in a Connect that loads the package", () => {
    mountAt(PACKAGE_MOUNT);
    expect(isEmbedded()).toBe(true);
    expect(workspaceRouteId()).toBe("/_app/issueyard/$workspace");
    expect(paths.home()).toBe("/issueyard");
    expect(paths.onboarding()).toBe("/issueyard/onboarding");
    expect(paths.workspace("acme")).toBe("/issueyard/acme");
    expect(paths.project("acme", "IY")).toBe("/issueyard/acme/IY");
    expect(paths.issue("acme", "IY-7")).toBe("/issueyard/acme/issue/IY-7");
    expect(paths.plan("acme", "IY-7", "2")).toBe(
      "/issueyard/acme/issue/IY-7/plans/2",
    );
    expect(paths.workspaceSettings("acme", "members")).toBe(
      "/issueyard/acme/settings/members",
    );
    expect(paths.projectSettings("acme", "IY")).toBe(
      "/issueyard/acme/IY/settings/general",
    );
    expect(routeTo("/$workspace/$projectKey")).toBe(
      "/issueyard/$workspace/$projectKey",
    );
    expect(myAgentsHref("acme", { code: "ABCD" })).toBe(
      "/issueyard/acme/settings/my-agents?pairAgent=ABCD",
    );
  });

  it("reads a URL as our own Connect would", () => {
    mountAt(PACKAGE_MOUNT);
    expect(appPath("/issueyard")).toBe("/");
    expect(appPath("/issueyard/acme/IY")).toBe("/acme/IY");
    // Connect's own pages hold no workspace.
    expect(appPath("/d/acme")).toBe("/");
    expect(appPath("/issueyardish/acme")).toBe("/");
  });

  it("takes a trailing slash or the root as given", () => {
    mountAt("/issueyard/");
    expect(mountPath()).toBe("/issueyard");
    mountAt("/");
    expect(isEmbedded()).toBe(false);
  });
});

describe("the Switchboard a Connect that isn't ours talks to", () => {
  it("is the home chosen in the first run, before any default drive", () => {
    mountAt(PACKAGE_MOUNT);
    expect(switchboardOrigin(undefined)).toBeUndefined();
    expect(switchboardOrigin("https://other.example/d/vault")).toBe(
      "https://other.example",
    );
    chooseHome("https://switchboard.example/");
    expect(switchboardOrigin(undefined)).toBe("https://switchboard.example");
    expect(switchboardOrigin("https://other.example/d/vault")).toBe(
      "https://switchboard.example",
    );
  });

  it("is never a desktop's local Switchboard, which has an install to claim", () => {
    expect(localSwitchboardOrigin("http://localhost:7879/d/system")).toBe(
      "http://127.0.0.1:7879",
    );
    mountAt(PACKAGE_MOUNT);
    expect(
      localSwitchboardOrigin("http://localhost:7879/d/system"),
    ).toBeUndefined();
  });

  it("stays the first default drive's in our own Connect", () => {
    chooseHome("https://switchboard.example/");
    expect(switchboardOrigin("https://owner.example/d/system")).toBe(
      "https://owner.example",
    );
    expect(switchboardOrigin(undefined)).toBeUndefined();
  });
});
