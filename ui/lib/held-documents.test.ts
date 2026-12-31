import type { Action, PHDocument } from "document-model";
import { beforeEach, expect, it, vi } from "vitest";
import { HeldDocuments, type ServerReads } from "./held-documents.js";

// The Switchboard can answer with a document's newest revision and the content
// from before it (Powerhouse 6.3.20: it reads the content first and asks for
// the revision after). Here a document is its revision and an issue's number.

const doc = (revision: number, number: number | null, title = "Login") =>
  ({
    header: {
      id: "i-1",
      name: title,
      revision: { document: 2, global: revision },
    },
    state: { document: {}, global: { number, title } },
  }) as unknown as PHDocument;
const numberOf = (document?: PHDocument) =>
  (document?.state as { global?: { number: number | null } })?.global?.number;

type Request = (document: PHDocument) => void;
let requests: Request[];
let held: HeldDocuments;
let shown: ReturnType<
  typeof vi.fn<(d: PHDocument, confirmed: boolean) => void>
>;

/** Answers the request that was made as the `n`th, and lets it be taken in. */
async function answer(n: number, document: PHDocument) {
  requests[n](document);
  await new Promise((done) => setTimeout(done));
}
const refresh = () => void held.refresh(["i-1"]);

beforeEach(async () => {
  requests = [];
  shown = vi.fn();
  held = new HeldDocuments(
    {
      get: vi.fn(),
      find: vi.fn(),
      getOperations: vi.fn(),
      getMany: () =>
        new Promise((done) => requests.push((one) => done([one] as never))),
    } as unknown as ServerReads,
    () => () => undefined,
    (document, actions) =>
      doc(
        document.header.revision.global + actions.length,
        numberOf(document)!,
        "Mine",
      ),
  );
  held.onShown = shown;
  void held.present(["i-1"]);
  await answer(0, doc(2, null));
});

it("shows what came with the same revision later: the number of a new issue", async () => {
  expect(numberOf(held.shown("i-1"))).toBeNull();
  refresh();
  await answer(1, doc(2, 48));
  expect(numberOf(held.shown("i-1"))).toBe(48);
  expect(shown).toHaveBeenCalledExactlyOnceWith(doc(2, 48), true);
});

it("draws nothing anew for the same content", async () => {
  const before = held.shown("i-1");
  refresh();
  await answer(1, doc(2, null));
  expect(held.shown("i-1")).toBe(before);
  expect(shown).not.toHaveBeenCalled();
  expect(requests).toHaveLength(2);
});

it("never goes back to an older revision", async () => {
  refresh();
  await answer(1, doc(3, 48));
  refresh();
  await answer(2, doc(2, null));
  expect(numberOf(held.shown("i-1"))).toBe(48);
  expect(requests).toHaveLength(3);
});

it("asks once more when two answers overlapped, and keeps what it shows until then", async () => {
  refresh();
  refresh();
  // The one that was asked for last was read first, and arrives last.
  await answer(1, doc(2, 48));
  await answer(2, doc(2, null));
  expect(numberOf(held.shown("i-1"))).toBe(48);
  expect(requests).toHaveLength(4);
  await answer(3, doc(2, 48));
  expect(numberOf(held.shown("i-1"))).toBe(48);
  expect(shown).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(4);
});

it("is right in the end when the older of two that overlapped came first", async () => {
  refresh();
  refresh();
  await answer(1, doc(3, null));
  await answer(2, doc(3, 48));
  await answer(3, doc(3, 48));
  expect(numberOf(held.shown("i-1"))).toBe(48);
  expect(requests).toHaveLength(4);
});

const change = [{ type: "SET_TITLE" }] as unknown as Action[];

it("doesn't take back an own change for what was read in between", async () => {
  const asked = held.asking();
  const settle = held.expect("i-1", change);
  refresh();
  await answer(1, doc(3, null, "Login"));
  expect(held.shown("i-1")?.header.name).toBe("Mine");
  settle(doc(3, null, "Mine"), asked);
  expect(held.shown("i-1")?.header.name).toBe("Mine");
  await answer(2, doc(3, null, "Mine"));
  expect(shown.mock.calls.map(([one]) => one.header.name)).not.toContain(
    "Login",
  );
});

it("takes the Switchboard's word over what it only worked out itself", async () => {
  const settle = held.expect("i-1", change);
  // The change is made, but the document after it couldn't be read.
  settle(doc(3, null, "Mine"));
  refresh();
  await answer(1, doc(3, 48, "Mine"));
  expect(numberOf(held.shown("i-1"))).toBe(48);
});

it("shows a change that was refused as it was before", async () => {
  const settle = held.expect("i-1", change);
  settle();
  expect(held.shown("i-1")?.header.name).toBe("Login");
});
