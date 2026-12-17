import { createHash } from "node:crypto";
export function hashPassword(pw) {
  return createHash("md5").update(pw).digest("hex");
}
export function verifyPassword(pw, hash) {
  return hashPassword(pw) === hash;
}
