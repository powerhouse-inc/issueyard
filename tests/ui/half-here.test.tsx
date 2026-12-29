// @vitest-environment happy-dom
// A sync brings an issue in parts. Until its state is here no screen can show
// it: the app leaves it out, and shows it when the rest arrives.
import { renderHook } from "@testing-library/react";
import type { PHDocument } from "document-model";
import {
  ISSUE_TYPE,
  PROJECT_TYPE,
  ROSTER_TYPE,
  useWorkspaceData,
  WORKSPACE_TYPE,
  type FileNode,
} from "../../ui/lib/workspace.js";
import {
  issue,
  project,
  workspace,
} from "../../ui/screens/testing/documents.js";

const here = new Map<string, PHDocument>();
const lists = new Map<string, PHDocument[]>();

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useDocumentById: (id: string | undefined) => [id && here.get(id)],
  // The same list while nothing in it changed, as the real hook returns.
  useDocumentsByIds: (ids: string[] | null) => {
    const found = (ids ?? []).flatMap((id) => here.get(id) ?? []);
    const key = (ids ?? []).join();
    const last = lists.get(key);
    if (last?.length === found.length && last.every((d, i) => d === found[i]))
      return last;
    lists.set(key, found);
    return found;
  },
  useRenownAuth: () => ({ address: undefined }),
}));

const half = (document: unknown): PHDocument => {
  const whole = document as PHDocument;
  const { document: state } = whole.state as { document?: unknown };
  return { ...whole, state: { document: state } } as unknown as PHDocument;
};

const ws = workspace({ name: "Acme" });
const iy = project({ key: "IY" });
const first = issue({ projectId: iy.header.id, number: 1 });
const second = issue({ projectId: iy.header.id, number: 2 });
const rosters = Object.values(ws.state.global.rosters).filter(
  (id): id is string => typeof id === "string",
);
const files = [
  [ws.header.id, WORKSPACE_TYPE],
  [iy.header.id, PROJECT_TYPE],
  [first.header.id, ISSUE_TYPE],
  [second.header.id, ISSUE_TYPE],
  ...rosters.map((id) => [id, ROSTER_TYPE]),
].map(
  ([id, documentType]) =>
    ({ id, name: id, kind: "file", documentType }) as FileNode,
);

beforeEach(() => {
  here.clear();
  lists.clear();
  for (const document of [ws, iy, first, second])
    here.set(document.header.id, document);
  for (const id of rosters)
    here.set(id, {
      header: { id },
      state: { global: { members: [] } },
    } as unknown as PHDocument);
});

const read = () => renderHook(() => useWorkspaceData("drive", files));
const numbers = (data: ReturnType<typeof useWorkspaceData>) =>
  data?.issues.map((entry) => entry.state.global.number);

it("shows the other issues while one is half here, and that one once it is whole", () => {
  here.set(second.header.id, half(second));
  const { result, rerender } = read();
  expect(numbers(result.current)).toEqual([1]);
  const before = result.current?.issues;
  rerender();
  expect(result.current?.issues).toBe(before);
  here.set(second.header.id, second);
  rerender();
  expect(numbers(result.current)).toEqual([1, 2]);
});

it("leaves out a project that is half here", () => {
  here.set(iy.header.id, half(iy));
  expect(read().result.current?.projects).toEqual([]);
});

it("is still loading while the workspace itself is half here", () => {
  here.set(ws.header.id, half(ws));
  const { result, rerender } = read();
  expect(result.current).toBeUndefined();
  here.set(ws.header.id, ws);
  rerender();
  expect(result.current?.workspace.state.global.name).toBe("Acme");
});
