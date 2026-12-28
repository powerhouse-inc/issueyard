import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";

export type Device = { endpoint: string; auth: string; p256dh: string };
export type Keys = { public_key: string; private_key: string };
export type Notice = { title: string; body: string; tag: string; path: string };

export function makeKeys(): Keys {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const { x, y } = publicKey.export({ format: "jwk" });
  return {
    public_key: Buffer.concat([
      Buffer.of(4),
      Buffer.from(x!, "base64url"),
      Buffer.from(y!, "base64url"),
    ]).toString("base64url"),
    private_key: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  };
}

export function validDevice({ endpoint, auth, p256dh }: Device) {
  if (
    endpoint.length > 1024 ||
    !URL.canParse(endpoint) ||
    !/^[\w-]{22}$/.test(auth) ||
    !/^[\w-]{87}$/.test(p256dh)
  )
    return false;
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash
  )
    return false;
  return (
    [
      "fcm.googleapis.com",
      "jmt17.google.com",
      "updates.push.services.mozilla.com",
    ].includes(url.hostname) ||
    url.hostname.endsWith(".push.apple.com") ||
    url.hostname.endsWith(".notify.windows.com")
  );
}

// RFC 8291, one aes128gcm record. The ephemeral sender key is unrelated to VAPID.
function encrypt(device: Device, notice: Notice) {
  const sender = createECDH("prime256v1");
  const key = sender.generateKeys();
  const client = Buffer.from(device.p256dh, "base64url");
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), client, key]);
  const secret = hkdfSync(
    "sha256",
    sender.computeSecret(client),
    Buffer.from(device.auth, "base64url"),
    info,
    32,
  );
  const salt = randomBytes(16);
  const derive = (label: string, size: number) =>
    Buffer.from(
      hkdfSync(
        "sha256",
        Buffer.from(secret),
        salt,
        "Content-Encoding: " + label + "\0",
        size,
      ),
    );
  const cipher = createCipheriv(
    "aes-128-gcm",
    derive("aes128gcm", 16),
    derive("nonce", 12),
  );
  const data = Buffer.from(JSON.stringify(notice) + "\x02");
  if (data.length + 16 > 4096) throw new Error("Push too large");
  return Buffer.concat([
    salt,
    Buffer.of(0, 0, 16, 0, key.length),
    key,
    cipher.update(data),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

// Apple limits how often a sender may change its token.
const tokens = new Map<string, { until: number; value: string }>();
function authorization(keys: Keys, aud: string) {
  const id = keys.public_key + aud;
  const now = Math.floor(Date.now() / 1000);
  const known = tokens.get(id);
  if (known && known.until > now) return known.value;
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const input =
    encode({ typ: "JWT", alg: "ES256" }) +
    "." +
    encode({ aud, exp: now + 43200, sub: "https://www.powerhouse.inc" });
  const signature = sign("sha256", Buffer.from(input), {
    key: createPrivateKey(keys.private_key),
    dsaEncoding: "ieee-p1363",
  });
  const value = `vapid t=${input}.${signature.toString("base64url")}, k=${keys.public_key}`;
  tokens.set(id, { until: now + 21600, value });
  return value;
}

export async function sendPush(keys: Keys, device: Device, notice: Notice) {
  if (!validDevice(device)) return 0;
  const response = await fetch(device.endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: authorization(keys, new URL(device.endpoint).origin),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      // A phone that is off or without signal gets it when it is back.
      TTL: String(12 * 60 * 60),
      Urgency: "high",
    },
    body: new Uint8Array(encrypt(device, notice)),
  });
  await response.body?.cancel();
  return response.status;
}
