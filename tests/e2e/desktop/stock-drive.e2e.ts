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

async function signIn(page: Page) {
  await page.goto("/");
  // Connect draws its account button before it answers clicks.
  await expect(async () => {
    await page.getByRole("button", { name: "Open Account" }).click();
    await page
      .getByRole("button", { name: "Connect", exact: true })
      .click({ timeout: 2_000 });
  }).toPass();
  await page.getByRole("button", { name: "Sign in as owner" }).click();
  await page.waitForURL((url) => url.port === String(CONNECT_PORT));
}

/** Creates a project in the drive's workspace and an issue in it. */
async function firstIssue(page: Page, title: string) {
  await page
    .getByRole("button", { name: t("project.first.action") })
    .last()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").first().fill("Website");
  await dialog
    .getByRole("button", { name: t("project.create.submit") })
    .click();
  await expect(dialog).toBeHidden();
  await page
    .getByRole("button", { name: t("header.newIssue") })
    .first()
    .click();
  await dialog.getByRole("textbox").first().fill(title);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByText(title).first()).toBeVisible();
  await expect(page.getByText("WEBS-1").first()).toBeVisible();
}

// Its own stack and Connect's dev server: too long for CI's two minutes.
test(
  "a drive on a Switchboard opens as the app, with its icon",
  { tag: "@slow" },
  async ({ page, renown }) => {
    const owner = await renown.identity("owner", "user");
    const id = await hostedDrive(owner, "Web Team");
    await signIn(page);
    await page.goto("/?modal=add-drive");
    await page.getByText("Add Drive", { exact: true }).click();
    await page.locator("input:visible").first().fill(`${SWITCHBOARD}/d/${id}`);
    await page
      .getByRole("button", { name: "Add drive", exact: true })
      .last()
      .click();
    await page.getByRole("button", { name: "Add new drive" }).click();
    await page.waitForURL(/\/d\//);
    await expect(page.getByText(t("project.first.title"))).toBeVisible();
    await firstIssue(page, "On the server");
    // Connect draws the drive with the icon `openDrive` gave it.
    await expect(
      page.locator('img[src^="data:image/webp"]').first(),
    ).toBeVisible();
  },
);

test(
  "a drive that exists only in the browser holds projects and numbered issues",
  { tag: "@slow" },
  async ({ page }) => {
    await signIn(page);
    await page.goto("/?modal=add-drive");
    await page.locator("input[name=name]").fill("Local");
    await page.getByRole("button", { name: "Create new drive" }).click();
    await page.waitForURL(/\/d\//);
    await expect(page.getByText(t("project.first.title"))).toBeVisible();
    await firstIssue(page, "Only here");
    await page.reload();
    await expect(page.getByText("Only here").first()).toBeVisible();
    // A link to another page of the same drive, as somebody pastes it.
    await page.evaluate(() => {
      const [slug] = location.hash.slice(2).split("/");
      location.hash = `/${slug}/dashboards`;
    });
    await expect(
      page.getByText(t("dashboards.type.activity_feed")).first(),
    ).toBeVisible();
  },
);
