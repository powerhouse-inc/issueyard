// @vitest-environment happy-dom
// Below 768 px the sidebar is a drawer over the page (12 §7), and Connect's
// bar of apps shows only with it (style.css).
import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar, SidebarProvider } from "../components/ui/sidebar.js";
import { routeTo } from "../lib/links.js";
import { SLIDE_MS } from "../lib/slide.js";
import { t } from "../strings/index.js";
import { Header } from "./header.js";
import { PhonePage } from "./phone-page.js";

const world = vi.hoisted(() => ({ drives: [] as object[] | undefined }));
vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<object>()),
  useDrives: () => world.drives,
}));
vi.mock("./breadcrumb.js", () => ({ HeaderBreadcrumb: () => null }));
vi.mock("./sidebar-update.js", () => ({ useUpdatePending: () => false }));
vi.mock("../screens/views/data/use-workspace.js", () => ({
  useViewsWorkspace: () => undefined,
}));
vi.mock("../screens/issue/new-issue-button.js", () => ({
  NewIssueButton: () => null,
}));

const width = window.innerWidth;
let leave: () => void;

async function show(px: number) {
  window.innerWidth = px;
  window.history.replaceState(null, "", "#/web/WEB");
  const root = createRootRoute({
    component: () => (
      <SidebarProvider>
        <Sidebar>
          <Link to={routeTo("/web/WEB")}>Project</Link>
          <Link to={routeTo("/web/inbox")}>Inbox</Link>
        </Sidebar>
        <PhonePage>
          <Header />
          <Outlet />
        </PhonePage>
      </SidebarProvider>
    ),
  });
  const page = (path: string) =>
    createRoute({
      getParentRoute: () => root,
      path,
      component: () => <p>{`page ${path}`}</p>,
    });
  const history = createHashHistory();
  leave = history.destroy;
  const router = createRouter({
    routeTree: root.addChildren([page("/web/WEB"), page("/web/inbox")]),
    history,
  });
  render(<RouterProvider router={router} />);
  await screen.findByText("page /web/WEB");
  return history;
}

const drawer = () => document.querySelector("[data-mobile=true]");
const withApps = () =>
  document.querySelector("[data-iy-sidebar-open]") !== null;
/** The page has the whole screen, without Connect's bar (style.css). */
const fullView = () =>
  document.querySelector("[data-iy-full-view]") !== null && !withApps();
const button = () =>
  screen.getByRole("button", { name: t("header.toggleSidebar") });

function swipe(element: Element, by: number) {
  const at = (x: number) => ({ touches: [{ clientX: 200 + x, clientY: 300 }] });
  fireEvent.touchStart(element, at(0));
  fireEvent.touchMove(element, at(by / 4));
  fireEvent.touchMove(element, at(by));
  fireEvent.touchEnd(element);
}
const page = () => screen.getByText("page /web/WEB");
const isClosed = () => waitFor(() => expect(drawer()).toBeNull());
/** Until the sidebar stands or has gone, and a step in the history was taken. */
const settled = () =>
  act(() => new Promise((done) => setTimeout(done, SLIDE_MS + 50)));

beforeEach(() => {
  world.drives = [];
});
afterEach(() => {
  cleanup();
  leave();
  window.innerWidth = width;
});

describe("the sidebar on a phone", () => {
  it("keeps search named when only the icon fits", async () => {
    await show(390);
    expect(
      screen.getByText(t("header.search")).classList.contains("max-md:sr-only"),
    ).toBe(true);
    expect(
      document.querySelector("header kbd")?.classList.contains("max-md:hidden"),
    ).toBe(true);
  });

  it("opens with a swipe to the right, and closes with one back", async () => {
    await show(390);
    expect(fullView()).toBe(true);
    swipe(page(), -120);
    expect(drawer()).toBeNull();
    swipe(page(), 120);
    expect(drawer()).not.toBeNull();
    expect(fullView()).toBe(false);
    expect(withApps()).toBe(true);
    swipe(screen.getByText("Inbox"), 120);
    expect(fullView()).toBe(false);
    swipe(screen.getByText("Inbox"), -120);
    await isClosed();
    expect(fullView()).toBe(true);
    expect(withApps()).toBe(false);
  });

  it("opens with the header's button, and closes with a tap beside it", async () => {
    await show(390);
    fireEvent.click(button());
    expect(fullView()).toBe(false);
    expect(withApps()).toBe(true);
    await settled();
    expect(
      document
        .querySelector("[data-slot=shell-content]")!
        .hasAttribute("inert"),
    ).toBe(true);
    fireEvent.click(document.querySelector("[data-slot=sidebar-scrim]")!);
    await isClosed();
    expect(fullView()).toBe(true);
  });

  it("closes when someone goes back, on the page they were on", async () => {
    await show(390);
    fireEvent.click(button());
    await settled();
    act(() => window.history.back());
    await isClosed();
    expect(window.location.hash).toBe("#/web/WEB");
    page();
  });

  it("closes with an entry, and with that of the page it is on", async () => {
    const history = await show(390);
    fireEvent.click(button());
    await settled();
    const index = history.location.state.__TSR_index;
    fireEvent.click(screen.getByText("Project"));
    await isClosed();
    await settled();
    expect(history.location.state.__TSR_index).toBe(index - 1);
    fireEvent.click(button());
    await settled();
    fireEvent.click(screen.getByText("Inbox"));
    await screen.findByText("page /web/inbox");
    await isClosed();
  });

  it("leaves Connect its bar where no button opens the sidebar", async () => {
    world.drives = undefined;
    await show(390);
    expect(fullView()).toBe(false);
  });

  it("is none on a larger screen", async () => {
    await show(1280);
    expect(fullView()).toBe(false);
    swipe(page(), 120);
    expect(drawer()).toBeNull();
    expect(document.querySelector("[data-slot=sidebar-scrim]")).toBeNull();
  });
});
