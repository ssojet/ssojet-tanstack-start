import { LOGIN_PATH } from './lib/paths'

/** Options for a sign-in link. */
export interface LoginOptions {
  /** Same-origin path to land on after login. Default: the current page. */
  returnTo?: string
  /** Send the user straight to one connection (needs `forwardLoginParams: ['connection_id']`). */
  connectionId?: string
  /** Route by email domain (needs `forwardLoginParams: ['login_hint']`). */
  loginHint?: string
  /** Extra `/auth/login` query parameters. The server forwards only allow-listed ones. */
  params?: Record<string, string>
}

/**
 * Client-side copy of the server rule: a path on this site, else `fallback`.
 * The server checks again; this only keeps a wrong value out of the URL.
 */
export function clientReturnTo(value: string | undefined, fallback = '/'): string {
  if (typeof value !== 'string' || value === '') return fallback
  if (value === '/') return value
  if (!/^\/[^/\\]/.test(value) || value.includes('\\')) return fallback
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
  if (/[\x00-\x1f\x7f]/.test(value)) return fallback
  return value
}

/** `/auth/login?...` for the given options. */
export function loginUrl(options: LoginOptions = {}, currentPath = '/'): string {
  const query = new URLSearchParams()
  for (const [k, v] of Object.entries(options.params ?? {})) query.set(k, v)
  if (options.connectionId !== undefined) query.set('connection_id', options.connectionId)
  if (options.loginHint !== undefined) query.set('login_hint', options.loginHint)
  query.set('returnTo', clientReturnTo(options.returnTo, clientReturnTo(currentPath)))
  return `${LOGIN_PATH}?${query.toString()}`
}
