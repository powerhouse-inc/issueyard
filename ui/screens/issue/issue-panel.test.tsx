// @vitest-environment happy-dom
// On a phone the issue side panel follows a rightward swipe and closes the
// same way its close button does, without stealing the sidebar's swipe or
// firing over text selection, horizontal scroll, sliders, or drag handles.
import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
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
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidebar, SidebarProvider } from "../../components/ui/sidebar.js";
import { PhonePage } from "../../shell/phone-page.js";
import { issue, project, workspace } from "../testing/documents.js";
import { IssuePanelHost } from "./issue-panel.js";

const iy = project({ key: "IY" });
const iy1 = issue({ projectId: iy.header.id, number: 1, title: "Swipe me" });
const ws = workspace();

vi.mock("../../lib/workspace-context.js", () => ({
  useWorkspace: () => ({
    workspace: ws,
    projects: [iy],
    issues: [iy1],
    plans: [],
    slug: "web",
    driveId: "drive-1",
    folders: {},
    me: "0x1",
    role: "member",
    roleFor: () => "member",
  }),
}));
vi.mock("../../lib/reactor.js", () => ({
  useDispatch: (doc: unknown) => [doc, vi.fn()],
}));
vi.mock("../../lib/use-index-api.js", () => ({
  useIndexApi: () => undefined,
}));
vi.mock("../../lib/account.js", () => ({
  useAccountPreferences: () => ({ preferences: {}, set: vi.fn() }),
}));
vi.mock("./activity-view.js", () => ({
  useIssueOperations: () => [],
}));
vi.mock("./new-issue-host.js", () => ({
  useNewIssue: () => vi.fn(),
}));
vi.mock("./writer.js", () => ({
  useIssueWriter: () => ({}),
}));
vi.mock("./issue-detail.js", () => ({
  IssueDetail: (props: { onClose?: () => void }) => (
    <div>
      <button type="button" onClick={props.onClose}>
        Close
      </button>
      <p id="panel-text">Issue body text</p>
      <div id="table-wrap" style={{ overflowX: "auto" }}>
        <table>
          <tbody>
            <tr>
              <td id="table-cell">Wide cell</td>
            </tr>
          </tbody>
        </table>
      </div>
      <pre id="code-block" style={{ overflowX: "auto" }}>
        <code id="code-text">const x = 1;</code>
      </pre>
      <div role="slider" aria-valuenow={50}>
        <span id="slider-thumb" />
      </div>
      <div style={{ touchAction: "none" }}>
        <span id="drag-handle" />
      </div>
    </div>
  ),
}));

const width = window.innerWidth;
let leave: (() => void) | undefined;

async function show(px: number, initialHash = "#/web/WEB?issue=IY-1") {
  window.innerWidth = px;
  window.history.replaceState(null, "", initialHash);
  const root = createRootRoute({
    component: () => (
      <SidebarProvider>
        <Sidebar>
          <p>Sidebar</p>
        </Sidebar>
        <PhonePage>
          <Outlet />
          <IssuePanelHost />
        </PhonePage>
      </SidebarProvider>
    ),
  });
  const page = createRoute({
    getParentRoute: () => root,
    path: "/web/WEB",
    component: () => <p>page /web/WEB</p>,
  });
  const history = createHashHistory();
  leave = history.destroy;
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history,
  });
  render(<RouterProvider router={router} />);
  await screen.findByText("page /web/WEB");
  if (initialHash.includes("issue="))
    await screen.findByText("Issue body text");
  return history;
}

const panel = () =>
  document.querySelector<HTMLElement>("[data-slot=issue-panel]");
const drawer = () => document.querySelector("[data-mobile=true]");
const settled = () => act(() => new Promise((done) => setTimeout(done, 50)));

function touch(x: number, y = 300) {
  return { touches: [{ clientX: x, clientY: y }] };
}

function swipe(element: Element, by: number) {
  fireEvent.touchStart(element, touch(200));
  fireEvent.touchMove(element, touch(200 + by / 4));
  fireEvent.touchMove(element, touch(200 + by));
  fireEvent.touchEnd(element);
}

function makeScrollable(element: Element, scrollLeft: number) {
  for (const [name, value] of Object.entries({
    scrollLeft,
    scrollWidth: 1000,
    clientWidth: 300,
  }))
    Object.defineProperty(element, name, { value, configurable: true });
}

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  cleanup();
  leave?.();
  leave = undefined;
  window.innerWidth = width;
  vi.restoreAllMocks();
});

describe("swiping the issue panel on a phone", () => {
  it("follows the finger to the right and closes with the same history as the close button", async () => {
    await show(390);
    const body = document.querySelector("#panel-text")!;

    fireEvent.touchStart(body, touch(100));
    fireEvent.touchMove(body, touch(140));
    expect(panel()!.style.transform).toBe("translateX(40px)");

    fireEvent.touchMove(body, touch(220));
    expect(panel()!.style.transform).toBe("translateX(120px)");
    expect(panel()).not.toBeNull();

    fireEvent.touchEnd(body);
    await waitFor(() => expect(panel()).toBeNull());
    expect(window.location.hash).toBe("#/web/WEB");
    expect(drawer()).toBeNull();

    // Browser back returns to the open issue, matching the close button.
    await settled();
    act(() => window.history.back());
    await waitFor(() => expect(panel()).not.toBeNull());
    expect(window.location.hash).toBe("#/web/WEB?issue=IY-1");
  });

  it("snaps back on a short swipe, a pull-back, a cancel, or a swipe left", async () => {
    await show(390);
    const body = document.querySelector("#panel-text")!;

    // Below the 56 px threshold.
    fireEvent.touchStart(body, touch(100));
    fireEvent.touchMove(body, touch(140));
    expect(panel()!.style.transform).toBe("translateX(40px)");
    fireEvent.touchEnd(body);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");

    // Past threshold then pulled back before release.
    fireEvent.touchStart(body, touch(100));
    fireEvent.touchMove(body, touch(220));
    fireEvent.touchMove(body, touch(130));
    expect(panel()!.style.transform).toBe("translateX(30px)");
    fireEvent.touchEnd(body);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");

    // Cancelled touch.
    fireEvent.touchStart(body, touch(100));
    fireEvent.touchMove(body, touch(220));
    fireEvent.touchCancel(body);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");

    // Swipe left does nothing.
    swipe(body, -120);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");
  });

  it("leaves the sidebar swipe intact when the panel is closed", async () => {
    await show(390, "#/web/WEB");
    expect(panel()).toBeNull();
    swipe(screen.getByText("page /web/WEB"), 120);
    expect(drawer()).not.toBeNull();
  });

  it("does not fire over selected text, scrolled tables or code blocks, sliders, or drag handles", async () => {
    await show(390);

    // Selected text.
    const text = document.querySelector("#panel-text")!;
    document.getSelection()!.selectAllChildren(text);
    swipe(text, 120);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");
    document.getSelection()!.removeAllRanges();

    // Sideways-scrolled table.
    makeScrollable(document.querySelector("#table-wrap")!, 40);
    swipe(document.querySelector("#table-cell")!, 120);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");

    // Sideways-scrolled code block.
    makeScrollable(document.querySelector("#code-block")!, 40);
    swipe(document.querySelector("#code-text")!, 120);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");

    // Slider.
    swipe(document.querySelector("#slider-thumb")!, 120);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");

    // Drag handle (touch-action: none).
    swipe(document.querySelector("#drag-handle")!, 120);
    expect(panel()).not.toBeNull();
    expect(panel()!.style.transform).toBe("");
  });

  it("does nothing on a desktop", async () => {
    await show(1280);
    const body = document.querySelector("#panel-text")!;
    fireEvent.touchStart(body, touch(100));
    fireEvent.touchMove(body, touch(220));
    expect(panel()!.style.transform).toBe("");
    fireEvent.touchEnd(body);
    expect(panel()).not.toBeNull();
    expect(window.location.hash).toBe("#/web/WEB?issue=IY-1");
  });

  it("closes without moving when the user prefers reduced motion", async () => {
    const original = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation((query) =>
      query === "(prefers-reduced-motion: reduce)"
        ? ({
            matches: true,
            media: query,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          } as unknown as MediaQueryList)
        : original(query),
    );
    await show(390);
    const body = document.querySelector("#panel-text")!;

    fireEvent.touchStart(body, touch(100));
    fireEvent.touchMove(body, touch(140));
    expect(panel()!.style.transform).toBe("");
    fireEvent.touchMove(body, touch(220));
    expect(panel()!.style.transform).toBe("");
    fireEvent.touchEnd(body);

    await waitFor(() => expect(panel()).toBeNull());
    expect(window.location.hash).toBe("#/web/WEB");
  });
});
