import crypto from "crypto";

const ENCRYPTION_KEY = process.env.SESSION_SECRET ?? "fallback-dev-key-32-chars-minimum!";

function getKey(): Buffer {
  return crypto.scryptSync(ENCRYPTION_KEY, "salt", 32);
}

export function encrypt(text: string): string {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-cbc", getKey(), iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  return iv.toString("hex") + ":" + encrypted;
}

export function decrypt(text: string): string {
  const [ivHex, encrypted] = text.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-cbc", getKey(), iv);
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

// Sign an arbitrary payload object into a tamper-proof, URL-safe token:
// base64url(payload).base64url(HMAC-SHA256). Used to make the OAuth `state`
// parameter verifiable so the callback can trust its contents.
export function signPayload(payload: unknown): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", ENCRYPTION_KEY)
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

// Verify and decode a token produced by signPayload. Returns null if the token
// is malformed or the signature does not match (constant-time comparison).
export function verifyPayload<T = unknown>(token: string): T | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = crypto
    .createHmac("sha256", ENCRYPTION_KEY)
    .update(body)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}
