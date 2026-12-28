import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { requireEnv } from "@/lib/env";

const VERSION = "v1";

function key() {
  const bytes = Buffer.from(requireEnv("MAILBOX_ENCRYPTION_KEY"), "base64");
  if (bytes.length !== 32) throw new Error("MAILBOX_ENCRYPTION_KEY must be 32 bytes, base64 encoded");
  return bytes;
}

// The mailbox id is authenticated too, so a ciphertext copied to another mailbox won't decrypt.
export function encryptPassword(password: string, mailboxId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv).setAAD(Buffer.from(mailboxId));
  const data = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), data].map((b) => b.toString("base64"))].join(".");
}

export function decryptPassword(stored: string, mailboxId: string): string {
  const [version, iv, tag, data] = stored.split(".");
  if (version !== VERSION || !iv || !tag || !data) throw new Error("Unreadable mailbox password");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"), { authTagLength: 16 })
    .setAAD(Buffer.from(mailboxId))
    .setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}
