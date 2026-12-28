import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomBytes,
  verify,
} from "node:crypto";
import { expect, it, vi, afterEach } from "vitest";
import { makeKeys, sendPush, validDevice } from "./web-push.js";

afterEach(() => vi.unstubAllGlobals());
it("signs for the push origin and encrypts the notice for the subscribed browser", async () => {
  const keys = makeKeys();
  const client = createECDH("prime256v1");
  const publicKey = client.generateKeys();
  const auth = randomBytes(16);
  const device = {
    endpoint: "https://web.push.apple.com/test",
    auth: auth.toString("base64url"),
    p256dh: publicKey.toString("base64url"),
  };
  const notice = {
    title: "IY-1",
    body: "New comment",
    path: "/test",
    tag: "example",
  };
  const post = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", post);
  for (const endpoint of [
    "https://localhost/",
    "https://fcm.googleapis.com.attacker.test",
    "https://a.push.apple.com:8080",
    "http://fcm.googleapis.com",
    "https://user@fcm.googleapis.com",
  ])
    expect(validDevice({ ...device, endpoint })).toBe(false);
  expect(await sendPush(keys, device, notice)).toBe(201);
  const options = post.mock.calls[0][1]!;
  expect(options.redirect).toBe("error");
  const header = new Headers(options.headers).get("authorization")!;
  const [head, payload, sig] = header.slice(8).split(",")[0].split(".");
  expect(JSON.parse(Buffer.from(payload, "base64url").toString()).aud).toBe(
    "https://web.push.apple.com",
  );
  expect(
    verify(
      "sha256",
      Buffer.from(head + "." + payload),
      { key: keys.private_key, dsaEncoding: "ieee-p1363" },
      Buffer.from(sig, "base64url"),
    ),
  ).toBe(true);
  const data = Buffer.from(options.body as Uint8Array);
  expect(data.readUInt32BE(16)).toBe(4096);
  const sender = data.subarray(21, 86);
  const info = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    publicKey,
    sender,
  ]);
  const ikm = Buffer.from(
    hkdfSync("sha256", client.computeSecret(sender), auth, info, 32),
  );
  const derive = (name: string, n: number) =>
    Buffer.from(
      hkdfSync(
        "sha256",
        ikm,
        data.subarray(0, 16),
        "Content-Encoding: " + name + "\0",
        n,
      ),
    );
  const decrypt = createDecipheriv(
    "aes-128-gcm",
    derive("aes128gcm", 16),
    derive("nonce", 12),
  );
  decrypt.setAuthTag(data.subarray(-16));
  expect(
    Buffer.concat([
      decrypt.update(data.subarray(86, -16)),
      decrypt.final(),
    ]).toString(),
  ).toBe(JSON.stringify(notice) + "\x02");
});
