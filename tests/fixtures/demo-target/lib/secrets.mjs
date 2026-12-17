export const API_TOKEN = "demo-not-a-real-token";
export function authHeader() {
  return { Authorization: `Bearer ${API_TOKEN}` };
}
