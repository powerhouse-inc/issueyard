// The package in a stock Connect, as a hosted environment runs it
// (hosts/stock/host.js): someone adds a drive from its Switchboard whose
// preferred editor is Issueyard, and the app opens in the drive, set up on
// the first visit, with several projects.
import { expect, test as base, type Page } from "@playwright/test";
import { rmSync } from "node:fs";
import { t } from "../../../ui/strings/index.js";
import {
  buildDesktopStack,
  freshDataDir,
  startPhRun,
} from "../../desktop/stack.js";
import { RenownDouble, type TestIdentity } from "../../harness/renown/index.js";
import { CONNECT_PORT, SWITCHBOARD_PORT } from "./fixture.js";

const SWITCHBOARD = `http://localhost:${SWITCHBOARD_PORT}`;
const CONNECT = `http://localhost:${CONNECT_PORT}`;

const test = base.extend<object, { renown: RenownDouble }>({
  renown: [
    // oxlint-disable-next-line no-empty-pattern
    async ({}, provide) => {
      buildDesktopStack();
      const renown = await RenownDouble.start();
      renown.account("owner", { username: "Owner" });
      const dataDir = freshDataDir("stock");
      const stack = await startPhRun({
        args: [
          "stock",
          "--switchboard-port",
          String(SWITCHBOARD_PORT),
          "--connect-port",
          String(CONNECT_PORT),
        ],
        dataDir,
        readyUrls: [`${SWITCHBOARD}/ready`, `${CONNECT}/`],
        env: { RENOWN_URL: renown.url },
      });
      try {
        await provide(renown);
      } finally {
        await stack.stop();
        await renown.stop();
        rmSync(dataDir, { recursive: true, force: true });
      }
    },
    { scope: "worker", timeout: 600_000 },
  ],
  baseURL: CONNECT,
});

async function call<T>(
  caller: TestIdentity,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch(`${SWITCHBOARD}/graphql`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await caller.bearerToken()}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as { data?: T; errors?: unknown };
  expect(body.errors).toBeUndefined();
  return body.data!;
}

/** A drive on the Switchboard that names our drive app, as Connect creates one there. */
async function hostedDrive(owner: TestIdentity, name: string) {
  const { createEmptyDocument } = await call<{
    createEmptyDocument: { id: string };
  }>(
    owner,
    `mutation { createEmptyDocument(documentType: "powerhouse/document-drive") { id } }`,
  );
  const { id } = createEmptyDocument;
  await call(
    owner,
    `mutation ($id: String!, $name: String!) {
      renameDocument(documentIdentifier: $id, name: $name) { id }
      setPreferredEditor(documentIdentifier: $id, preferredEditor: "workspace-app") { id }
    }`,
    { id, name },
  );
  return id;
}

async function addDrive(page: Page, id: string) {
  await page.goto("/?modal=add-drive");
  await page.getByText("Add Drive", { exact: true }).click();
  await page.getByRole("textbox").first().fill(`${SWITCHBOARD}/d/${id}`);
  await page
    .getByRole("button", { name: /add (new )?drive/i })
    .last()
    .click();
}

test("a drive on a hosted Switchboard opens as a workspace with several projects", async ({
  page,
  renown,
}) => {
  test.setTimeout(180_000);
  const owner = await renown.identity("owner", "user");
  const id = await hostedDrive(owner, "Web Team");
  await page.goto("/");
  await page
    .getByRole("button", { name: /renown|log ?in|sign in/i })
    .first()
    .click();
  await page.getByRole("button", { name: "Sign in as owner" }).click();
  await page.waitForURL((url) => url.port === String(CONNECT_PORT));

  await addDrive(page, id);
  await page.waitForURL(/\/d\//);
  await expect(page.getByText(t("project.first.title"))).toBeVisible({
    timeout: 30_000,
  });
  await page.screenshot({ path: ".ph/screens/stock-drive/first-open.png" });
});
