import fs from "node:fs";
import path from "node:path";

// Reads an uploaded file by name from the upload folder. Names that leave the folder are refused.
export function readUpload(root, name) {
  const base = path.resolve(root);
  const full = path.resolve(base, name);
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error("path escapes upload folder");
  return fs.readFileSync(full, "utf8");
}
