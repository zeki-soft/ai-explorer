import { createHash, timingSafeEqual } from 'node:crypto'

/** KAN-40 サーバーを起動せず検証できるよう認証判定を独立させる。 */
export function isAuthorized(header: string | undefined, token: string): boolean {
  // 空の認証情報は常に拒否する。
  if (!token) return false
  const digest = (s: string): Buffer => createHash('sha256').update(s).digest()
  return timingSafeEqual(digest(header ?? ''), digest(`Bearer ${token}`))
}
