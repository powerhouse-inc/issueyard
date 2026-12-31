// @vitest-environment happy-dom
// Files go up with the app's own sign-in, not with Connect's pass of ten
// seconds, which a slow clock lets run out.
import { Issue } from "document-models/issue";
import { expect, it, vi } from "vitest";

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  ambientRenownTokenProvider: () => Promise.resolve("a-token"),
}));

const { ownClient } = await import("./own-client.js");

it("asks for a place for the file with the sign-in of the app", async () => {
  const fetched = vi.fn<typeof fetch>(
    async () => new Response("", { status: 500 }),
  );
  vi.stubGlobal("fetch", fetched);
  const client = await ownClient("https://one.example");
  expect(await ownClient("https://one.example")).toBe(client);
  const file = new File(["bytes"], "a.txt", { type: "text/plain" });
  const documentId = Issue.utils.createDocument().header.id;
  const preprocessed = await client.preprocess(file, { documentId });
  await expect(client.upload({ preprocessed })).rejects.toThrow();
  expect(fetched).toHaveBeenCalledExactlyOnceWith(
    "https://one.example/attachments/reservations",
    expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ Authorization: "Bearer a-token" }),
    }),
  );
  vi.unstubAllGlobals();
});
