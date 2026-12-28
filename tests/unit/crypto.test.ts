import { randomBytes } from "node:crypto";
import { beforeEach, expect, test } from "vitest";
import { decryptPassword, encryptPassword } from "@/lib/crypto";

const newKey = () => (process.env.MAILBOX_ENCRYPTION_KEY = randomBytes(32).toString("base64"));
beforeEach(() => void newKey());

test("round trips, including unusual characters", () => {
  const password = "pä$$ wörd.🔑.";
  expect(decryptPassword(encryptPassword(password, "box-1"), "box-1")).toBe(password);
});

test("never contains the password, and differs every time", () => {
  const a = encryptPassword("hunter2hunter2", "box-1");
  expect(a).not.toContain("hunter2");
  expect(a).not.toContain(Buffer.from("hunter2hunter2").toString("base64"));
  expect(a).not.toBe(encryptPassword("hunter2hunter2", "box-1"));
});

test("fails for another mailbox, another key, or a changed value", () => {
  const stored = encryptPassword("secret", "box-1");
  expect(() => decryptPassword(stored, "box-2")).toThrow();
  const [v, iv, tag, data] = stored.split(".");
  const flipped = Buffer.from(data, "base64");
  flipped[0] ^= 1;
  expect(() => decryptPassword([v, iv, tag, flipped.toString("base64")].join("."), "box-1")).toThrow();
  // A shortened tag would be far easier to forge.
  const shortTag = Buffer.from(tag, "base64").subarray(0, 4).toString("base64");
  expect(() => decryptPassword([v, iv, shortTag, data].join("."), "box-1")).toThrow();
  newKey();
  expect(() => decryptPassword(stored, "box-1")).toThrow();
});

test("refuses a key that isn't 32 bytes", () => {
  process.env.MAILBOX_ENCRYPTION_KEY = Buffer.from("short").toString("base64");
  expect(() => encryptPassword("x", "box-1")).toThrow(/32 bytes/);
});
