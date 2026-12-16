import type { SessionData } from '@ssojet/server-js'

/**
 * Logout CSRF protection.
 *
 * `POST /auth/logout` needs two things:
 *
 * 1. A same-origin request: a browser-sent `Origin` (or, failing that,
 *    `Sec-Fetch-Site`) must match `APP_BASE_URL`. Cross-site form posts are
 *    refused before anything else happens.
 * 2. When a session exists, a CSRF token bound to it. The token is an HMAC of
 *    the session's subject and login nonce under a key derived from the
 *    session secret, so it changes with every login, cannot be computed
 *    without the server secret, and needs no extra cookie or storage.
 */

const LABEL = 'ssojet-logout-csrf-v1'
const encoder = new TextEncoder()

/** Form field and header the token is read from. */
export const CSRF_FIELD = 'csrf_token'
export const CSRF_HEADER = 'x-ssojet-csrf'

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  // Domain-separate from the session encryption key derived from the same secret.
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(`${LABEL}\0${secret}`))
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}

function binding(session: SessionData): string {
  const { sub, nonce, iat } = session.user
  return [LABEL, sub, typeof nonce === 'string' ? nonce : '', String(iat ?? '')].join('\0')
}

async function tokenWith(secret: string, session: SessionData): Promise<string> {
  const sig = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(secret),
    encoder.encode(binding(session)),
  )
  return toBase64Url(new Uint8Array(sig))
}

/** The logout CSRF token for a session, computed with the current (first) secret. */
export function csrfTokenFor(session: SessionData, secrets: readonly string[]): Promise<string> {
  const first = secrets[0]
  if (first === undefined) throw new TypeError('No session secret configured')
  return tokenWith(first, session)
}

/** Compares in time independent of where the strings differ. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** True when `token` is valid for `session` under any configured secret (key rotation). */
export async function verifyCsrfToken(
  token: string | null | undefined,
  session: SessionData,
  secrets: readonly string[],
): Promise<boolean> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 128) return false
  let ok = false
  for (const secret of secrets) {
    // Check every secret so timing does not reveal which one matched.
    if (timingSafeEqual(token, await tokenWith(secret, session))) ok = true
  }
  return ok
}

/**
 * True when the request comes from the app's own origin, or from a client
 * that sends neither `Origin` nor `Sec-Fetch-Site` (not a browser; such a
 * request still needs the CSRF token when a session exists).
 */
export function isSameOriginRequest(request: Request, appOrigin: string): boolean {
  const origin = request.headers.get('origin')
  if (origin !== null) return origin === appOrigin
  const site = request.headers.get('sec-fetch-site')
  if (site !== null) return site === 'same-origin'
  return true
}
