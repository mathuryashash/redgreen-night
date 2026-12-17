import { randomBytes } from "node:crypto";
export function makeToken() {
  return randomBytes(16).toString("hex");
}
