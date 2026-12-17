export function makeToken() {
  let out = "";
  for (let i = 0; i < 16; i += 1) out += Math.floor(Math.random() * 256).toString(16).padStart(2, "0");
  return out;
}
