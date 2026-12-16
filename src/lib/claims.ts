import type { SessionData, UserClaims } from '@ssojet/server-js'
import type { JsonValue, SessionResponse, SessionUser } from './types'

/** Protocol and token-ish claims that are never exposed to the browser. */
const HIDDEN_CLAIMS = new Set([
  'iss',
  'aud',
  'exp',
  'iat',
  'nbf',
  'nonce',
  'at_hash',
  'c_hash',
  'jti',
  'access_token',
  'refresh_token',
  'id_token',
])

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** Browser-safe view of the user. Contains no tokens. */
export function toSessionUser(user: UserClaims): SessionUser {
  // The claims come from a verified, JSON-decoded ID token: JSON values only.
  const claims: { [claim: string]: JsonValue } = {}
  for (const [key, value] of Object.entries(user)) {
    if (!HIDDEN_CLAIMS.has(key)) claims[key] = value as JsonValue
  }
  return {
    sub: user.sub,
    email: stringOrNull(user.email),
    name: stringOrNull(user.name),
    claims,
  }
}

/**
 * The `GET /auth/session` body. Built field by field: tokens cannot leak in.
 * `csrfToken` is required for a signed-in session; build it with `csrfTokenFor()`.
 */
export function toSessionResponse(
  session: SessionData | null,
  csrfToken: string | null,
): SessionResponse {
  if (!session || csrfToken === null) return { isAuthenticated: false, user: null }
  return {
    isAuthenticated: true,
    user: toSessionUser(session.user),
    expiresAt: session.expiresAt,
    csrfToken,
  }
}

function claimList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return value.split(' ')
  return []
}

/** True when the user's claim equals `value` (strict equality). */
export function claimEquals(user: UserClaims | null, claim: string, value: unknown): boolean {
  return user !== null && user[claim] === value
}

/**
 * True when an array claim (or a space-separated string claim, such as
 * `scope`) contains every given value.
 */
export function claimIncludes(
  user: UserClaims | null,
  claim: string,
  ...values: unknown[]
): boolean {
  if (user === null) return false
  const list = claimList(user[claim])
  return values.every((v) => list.includes(v))
}
