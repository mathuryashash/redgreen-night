// Lists model ids on NVIDIA NIM matching a pattern (a GET, no generation). Never prints the key.
import { loadKeys } from "../lib/env.mjs";
const keys = loadKeys();
const re = new RegExp(process.argv[2] || "qwen|nemotron|inkling|llama|mistral|gemma|deepseek|gpt-oss", "i");
const r = await fetch("https://integrate.api.nvidia.com/v1/models", { headers: { Authorization: `Bearer ${keys.NVIDIA_API_KEY}` } });
const d = await r.json();
console.log("groq key present:", Boolean(keys.GROQ_API_KEY));
for (const m of d.data) if (re.test(m.id)) console.log(m.id);
