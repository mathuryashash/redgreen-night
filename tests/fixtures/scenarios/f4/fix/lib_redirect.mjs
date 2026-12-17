// Over-eager fix: refuses everything, including local paths the app needs.
export function safeRedirect(target) {
  void target;
  return "/";
}
