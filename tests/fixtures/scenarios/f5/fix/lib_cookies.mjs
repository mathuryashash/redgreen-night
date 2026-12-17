export function sessionCookie(id) {
  return `sid=${id}; Path=/; HttpOnly; SameSite=Lax`;
}
