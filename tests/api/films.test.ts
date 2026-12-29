// Films that play while they load (14 §8), on a Switchboard with real access
// decisions: a pass opens one film to one person, for as long as they may read
// the issue that holds it.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import { PASS_MS } from "../../subgraphs/issueyard/films.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const FILM = Uint8Array.from({ length: 200_000 }, (_, i) => (i * 7) % 251);
const PAGE = new TextEncoder().encode("<script>alert(1)</script>");
const hashOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

let tracker: Tracker;
let alice: TestIdentity;
let ben: TestIdentity;
let mallory: TestIdentity;
let workspace: TrackerWorkspace;
let filmIssue: string;
let pageIssue: string;

/** The harness loads the package under this name. */
const films = () =>
  `${tracker.switchboard.url}/api/issueyard-test-package/films`;
const authed = async (caller: TestIdentity) => ({
  authorization: `Bearer ${await caller.bearerToken()}`,
});

async function attach(bytes: Uint8Array, mimeType: string, name: string) {
  const { url } = tracker.switchboard;
  const project = await tracker.createProject(
    alice,
    workspace,
    name.slice(0, 4).toUpperCase(),
  );
  const issue = await tracker.createIssue(workspace, project, name, [
    Issue.actions.addAttachment({
      id: randomUUID(),
      ref: `attachment://v1:${hashOf(bytes)}`,
      name,
      mimeType,
      sizeBytes: bytes.length,
      at: new Date().toISOString(),
    }),
  ]);
  const reserved = await fetch(`${url}/attachments/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await authed(alice)) },
    body: JSON.stringify({
      mimeType,
      fileName: name,
      clientHash: hashOf(bytes),
      sizeBytes: bytes.length,
    }),
  });
  expect(reserved.status).toBe(201);
  const { reservationId } = (await reserved.json()) as {
    reservationId: string;
  };
  const sent = await fetch(`${url}/attachments/reservations/${reservationId}`, {
    method: "PUT",
    headers: {
      "content-type": "application/octet-stream",
      ...(await authed(alice)),
    },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
  expect(sent.status).toBe(200);
  return issue;
}

const askPass = async (
  caller: TestIdentity | undefined,
  bytes: Uint8Array,
  issue: string,
) =>
  fetch(`${films()}/${hashOf(bytes)}/pass?documentId=${issue}`, {
    method: "POST",
    headers: caller ? await authed(caller) : {},
  });
async function passOf(caller: TestIdentity) {
  const answer = await until(
    () => askPass(caller, FILM, filmIssue),
    (response) => response.status === 200,
    10_000,
  );
  expect(answer.status, await answer.clone().text()).toBe(200);
  return ((await answer.json()) as { pass: string }).pass;
}
const watch = (pass: string, range?: string) =>
  fetch(`${films()}/watch?pass=${pass}`, range ? { headers: { range } } : {});
const bytesOf = async (response: Response) =>
  new Uint8Array(await response.arrayBuffer());

beforeAll(async () => {
  tracker = await startTracker({
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  alice = await tracker.identity("alice");
  ben = await tracker.identity("ben");
  mallory = await tracker.identity("mallory");
  workspace = await tracker.createWorkspace(alice, "films");
  await tracker.addMember(workspace, ben);
  filmIssue = await attach(FILM, "video/mp4", "film.mp4");
  pageIssue = await attach(PAGE, "text/html", "page.html");
}, 120_000);

afterAll(async () => {
  vi.useRealTimers();
  await tracker?.stop();
});

// AC 14-27
it("hands out the film in the pieces a player asks for", async () => {
  const pass = await passOf(alice);
  const size = FILM.length;
  for (const [range, start, end] of [
    ["bytes=0-", 0, size - 1],
    ["bytes=100-199", 100, 199],
    ["bytes=150000-", 150_000, size - 1],
    ["bytes=-10", size - 10, size - 1],
    [`bytes=${size - 5}-${size + 100}`, size - 5, size - 1],
  ] as const) {
    const piece = await watch(pass, range);
    expect(piece.status).toBe(206);
    expect(piece.headers.get("content-range")).toBe(
      `bytes ${start}-${end}/${size}`,
    );
    expect(piece.headers.get("content-type")).toBe("video/mp4");
    expect(piece.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await bytesOf(piece)).toEqual(FILM.slice(start, end + 1));
  }
  const beyond = await watch(pass, `bytes=${size}-`);
  expect(beyond.status).toBe(416);
  expect(beyond.headers.get("content-range")).toBe(`bytes */${size}`);
  const whole = await watch(pass);
  expect(whole.status).toBe(200);
  expect(await bytesOf(whole)).toEqual(FILM);
}, 60_000);

// AC 14-27
it("gives a pass to nobody else, for no other issue and for nothing but films", async () => {
  await passOf(alice);
  const answers = [
    await askPass(mallory, FILM, filmIssue),
    await askPass(undefined, FILM, filmIssue),
    // Alice may read this issue, but it doesn't hold the film.
    await askPass(alice, FILM, pageIssue),
    await askPass(alice, PAGE, pageIssue),
    await askPass(alice, FILM, "no-such-issue"),
  ];
  for (const answer of answers) {
    expect(answer.status).toBe(404);
    expect(await answer.json()).toEqual({ error: "No such film." });
  }
}, 60_000);

// AC 14-27
it("opens nothing with a pass that was changed or is over, and tells nothing in it", async () => {
  const pass = await passOf(alice);
  const readable = Buffer.from(pass, "base64url").toString("latin1");
  expect(readable).not.toContain(hashOf(FILM));
  const changed = Buffer.from(pass, "base64url");
  changed[40] ^= 1;
  for (const bad of ["", "x", pass.slice(0, 30), changed.toString("base64url")])
    expect((await watch(bad, "bytes=0-")).status).toBe(404);
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + PASS_MS + 1000);
  const over = await watch(pass, "bytes=0-");
  vi.mocked(Date.now).mockRestore();
  expect(over.status).toBe(404);
  expect((await watch(pass, "bytes=0-0")).status).toBe(206);
}, 60_000);

// AC 14-27
it("stops between two pieces for a person who was taken out", async () => {
  const pass = await passOf(ben);
  expect((await watch(pass, "bytes=0-99")).status).toBe(206);
  const removed = await tracker.call(
    `mutation ($w: PHID!, $address: EthereumAddress!) { removeMember(workspaceId: $w, address: $address) }`,
    { w: workspace.workspaceId, address: ben.address },
    alice,
  );
  expect(removed.errors ?? []).toEqual([]);
  const after = await until(
    () => watch(pass, "bytes=100-199"),
    (response) => response.status === 404,
    10_000,
  );
  expect(after.status).toBe(404);
  expect((await watch(await passOf(alice), "bytes=0-99")).status).toBe(206);
}, 60_000);
