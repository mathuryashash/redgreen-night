import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
export function hashPassword(pw, salt = randomBytes(8).toString("hex")) {
  return `${salt}:${scryptSync(pw, salt, 32).toString("hex")}`;
}
export function verifyPassword(pw, stored) {
  const [salt, hex] = stored.split(":");
  return timingSafeEqual(Buffer.from(hex, "hex"), scryptSync(pw, salt, 32));
}
