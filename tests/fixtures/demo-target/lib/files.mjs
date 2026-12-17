import fs from "node:fs";
import path from "node:path";

// Reads an uploaded file by name from the upload folder.
export function readUpload(root, name) {
  return fs.readFileSync(path.join(root, name), "utf8");
}
