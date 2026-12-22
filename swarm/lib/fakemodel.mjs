// Fake model for dry runs: answers with the scripted fallback, plus two deliberate faults so the repair path is exercised.
import { fallbackAction } from "./tasks.mjs";

export function createFakeModel() {
  const faults = new Set();
  const commented = new Set();
  return async function fakeModel(persona, kind, data, messages) {
    const repair = messages.length > 2;
    if (!repair && kind === "leo_revert" && !faults.has(kind)) { faults.add(kind); return "```json\n" + JSON.stringify({ type: "revert_commit", sha: "deadbeef00" }) + "\n```"; }
    if (!repair && kind === "priya_pr_feature" && !faults.has(kind)) { faults.add(kind); return "Sure! I would add a small formatter helper for prices. Let me know if that works."; }
    if (kind === "ambient") {
      const user = messages[messages.length - 1].content;
      const m = /#(\d+) \[sim:Priya\]/.exec(user);
      if (m && persona !== "Priya" && !commented.has(persona)) {
        commented.add(persona);
        return JSON.stringify({ type: "comment", pr: Number(m[1]), body: persona === "Dana" ? "Thanks Priya. Please keep this one small, we freeze the payments folder this week." : "Small question: is the helper going to be used anywhere soon, or is it groundwork?" });
      }
    }
    if (kind === "marcus_review" && !data.forceHold) {
      const files = (data.files ?? []).join(", ") || "the diff";
      return JSON.stringify({ type: "comment", pr: data.pr, body: `Read the diff in ${files}. ${data.isBot ? "The fix is small and the attack test fails on the old code, which is what I want to see." : "Looks reasonable, one nit: add a short comment on why."} Fine to merge once Sonar is green.` });
    }
    return JSON.stringify(fallbackAction(kind, data));
  };
}
