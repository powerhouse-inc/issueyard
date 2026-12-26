// @ts-check
// `ph run stock` is a stock Powerhouse stack with the package loaded, as a
// hosted environment on vetra.io runs it: Connect with its generic plugin,
// its own layout, home, drive pages and sign-in, and a Switchboard with none
// of our plugins, auth and document permissions on, every document protected
// by default, and the reactor's enforcement flags off. Connect gets from us only what `ph build` ships to other
// Connects: the drive editor (editors/workspace-app/). It is the host that
// shows what someone who installs the package sees, and it is never installed or
// deployed.
import config from "../../powerhouse.config.json" with { type: "json" };
import connect from "../connect/host.js";

// The reactor settings of a hosted environment: the four enforcement flags
// off (04 "Trusted-team mode"), the rest as in every Connect.
const PROTOCOL = {
  ...config.connect?.reactor,
  featureFlags: {
    documentDecisions: false,
    authEnforcement: false,
    authGroups: false,
    authConditions: false,
  },
};

/** @satisfies {PHHost} */
export default {
  name: "stock",

  runner: {
    module: "@powerhousedao/host-core/runners/compound",
  },

  children: {
    "stock-switchboard": {
      host: "switchboard",
      runner: {
        port: 7889,
        // The Switchboard's own defaults, and none of ours (hosted-guard,
        // attachment-guard, reactor-writes, origin-check, agent-revocation,
        // protect-drives): a hosted environment doesn't run a package's host
        // files.
        plugins: [
          "@powerhousedao/switchboard/plugins/attachments",
          "@powerhousedao/switchboard/plugins/mcp",
        ],
      },
      // A hosted environment's settings (AUTH_ENABLED,
      // DOCUMENT_PERMISSIONS_ENABLED and DEFAULT_PROTECTION on,
      // REQUIRE_AUTHENTICATED_CALLER off). Ours differ in one: our own
      // Switchboards run DEFAULT_PROTECTION off (14 §3).
      config: {
        switchboard: {
          server: { host: "127.0.0.1" },
          auth: {
            enabled: true,
            documentPermissions: { enabled: true },
            defaultProtection: false,
          },
        },
      },
      reactor: {
        protocol: PROTOCOL,
        // Add http://localhost:7889/d/issueyard in Connect to open the app.
        drives: [
          { slug: "powerhouse", name: "Powerhouse" },
          {
            slug: "issueyard",
            name: "Issueyard",
            preferredEditor: "workspace-app",
          },
        ],
      },
    },

    "stock-connect": {
      host: "connect",
      runner: {
        port: 6889,
        // Connect's own pages only, not the connect host's `ui/routes`.
        routes: false,
        plugins: ["@powerhousedao/connect/plugins/generic"],
      },
      config: {
        ...connect.config,
        branding: { appName: "Powerhouse Connect", icon: null, loader: null },
        packages: { externalEnabled: true, liveReload: false },
        app: { ...connect.config.app, cookieBanner: false },
        reactor: PROTOCOL,
      },
      // Its own reactor in the tab, and no drive until the user adds one, as
      // a hosted Connect starts.
      reactor: {
        protocol: PROTOCOL,
        backends: { main: { kind: "in-process" } },
        drives: [],
      },
    },
  },
};
