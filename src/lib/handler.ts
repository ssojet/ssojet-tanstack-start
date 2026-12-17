import { CallbackError, type SessionData, type SSOJetClient, TokenError } from '@ssojet/server-js'
import { toSessionResponse } from './claims'
import { isSecure } from './config'
import {
  appendCookies,
  type CookieJar,
  type CookieOp,
  parseCookieHeader,
  planSessionClear,
  planSessionWrite,
  planTransactionClear,
  planTransactionWrite,
  readSessionCookie,
  readTransactionCookie,
} from './cookies'
import { CSRF_FIELD, CSRF_HEADER, csrfTokenFor, isSameOriginRequest, verifyCsrfToken } from './csrf'
import { AUTH_PATHS, CALLBACK_PATH, LOGIN_PATH, LOGOUT_PATH, SESSION_PATH } from './paths'
import { safeReturnTo } from './return-to'
import type { SSOJetOptions } from './types'

/** Largest logout form body read. A real one is well under 1 KiB. */
const MAX_LOGOUT_BODY_BYTES = 8 * 1024

function respond(
  status: number,
  headers: Record<string, string>,
  cookies: CookieOp[] = [],
  body: BodyInit | null = null,
): Response {
  const h = new Headers({ 'Cache-Control': 'no-store', ...headers })
  appendCookies(h, cookies)
  return new Response(body, { status, headers: h })
}

function json(data: unknown, status: number, cookies: CookieOp[] = [], extra = {}): Response {
  return respond(
    status,
    { 'Content-Type': 'application/json', Vary: 'Cookie', ...extra },
    cookies,
    JSON.stringify(data),
  )
}

function redirect(location: string, cookies: CookieOp[], status = 302): Response {
  return respond(status, { Location: location }, cookies)
}

/** Validates the session cookie in a jar. Invalid, expired or foreign sessions are anonymous. */
export async function sessionFromJar(
  client: SSOJetClient,
  jar: CookieJar,
): Promise<SessionData | null> {
  const sealed = readSessionCookie(jar)
  if (!sealed) return null
  try {
    return await client.readSession(sealed)
  } catch {
    return null
  }
}

/** The valid session carried by a request's cookies, or null. */
export function sessionFromRequest(
  client: SSOJetClient,
  request: Request,
): Promise<SessionData | null> {
  return sessionFromJar(client, parseCookieHeader(request.headers.get('cookie')))
}

/** The logout CSRF token for a session. */
export function csrfTokenForSession(client: SSOJetClient, session: SessionData): Promise<string> {
  return csrfTokenFor(session, client.config.sessionSecrets)
}

/** The `GET /auth/session` body for a request. */
export async function sessionResponseFor(client: SSOJetClient, request: Request) {
  const session = await sessionFromRequest(client, request)
  return toSessionResponse(session, session ? await csrfTokenForSession(client, session) : null)
}

/**
 * A fresh access token for the request's session, refreshing it when it is
 * about to expire. `cookies` holds the `Set-Cookie` values that persist a
 * refreshed session: the caller must add them to its response. Returns null
 * when there is no valid session.
 */
export async function accessTokenFor(
  client: SSOJetClient,
  request: Request,
): Promise<{ accessToken: string; setCookies: string[] } | null> {
  const jar = parseCookieHeader(request.headers.get('cookie'))
  const current = await sessionFromJar(client, jar)
  if (!current) return null
  const { accessToken, session, changed } = await client.getAccessToken(current)
  if (!changed) return { accessToken, setCookies: [] }
  const ops = planSessionWrite(await client.sealSession(session), jar, {
    secure: isSecure(client),
    ttlSec: client.config.sessionTtlSec,
  })
  const headers = new Headers()
  appendCookies(headers, ops)
  return { accessToken, setCookies: headers.getSetCookie() }
}

/**
 * Query parameters of `/auth/login` forwarded to SSOJet, the same list as
 * @ssojet/express. Anything else on the query string is ignored.
 */
export const FORWARDED_LOGIN_PARAMS = [
  'connection_id',
  'connection',
  'organization',
  'login_hint',
  'prompt',
] as const

async function login(client: SSOJetClient, url: URL): Promise<Response> {
  const returnTo = safeReturnTo(url.searchParams.get('returnTo'))
  const authorizationParams: Record<string, string> = {}
  for (const key of FORWARDED_LOGIN_PARAMS) {
    const value = url.searchParams.get(key)
    if (value !== null) authorizationParams[key] = value
  }
  const { authorizationUrl, transactionCookie } = await client.startLogin({
    returnTo,
    ...(Object.keys(authorizationParams).length > 0 ? { authorizationParams } : {}),
  })
  return redirect(authorizationUrl, planTransactionWrite(transactionCookie, isSecure(client)))
}

function optional<K extends string>(key: K, value: string | null): { [P in K]?: string } {
  return value === null ? {} : ({ [key]: value } as { [P in K]?: string })
}

/**
 * Refuses a session whose ID token lacks `exp` or `iat`. OpenID Connect
 * requires both; @ssojet/server-js 0.3 checks them only when present.
 */
async function requireTimeClaims(client: SSOJetClient, sealed: string): Promise<void> {
  const { user } = await client.readSession(sealed)
  if (typeof user.exp !== 'number' || typeof user.iat !== 'number') {
    throw new TokenError('The ID token is missing the required "exp" or "iat" claim')
  }
}

async function callback(client: SSOJetClient, request: Request, url: URL): Promise<Response> {
  const jar = parseCookieHeader(request.headers.get('cookie'))
  const secure = isSecure(client)
  const q = url.searchParams
  try {
    const { sessionCookie, returnTo } = await client.handleCallback({
      transactionCookie: readTransactionCookie(jar),
      ...optional('code', q.get('code')),
      ...optional('state', q.get('state')),
      ...optional('error', q.get('error')),
      ...optional('error_description', q.get('error_description')),
    })
    await requireTimeClaims(client, sessionCookie)
    const cookies = [
      ...planSessionWrite(sessionCookie, jar, { secure, ttlSec: client.config.sessionTtlSec }),
      ...planTransactionClear(secure),
    ]
    return redirect(`${client.config.appBaseUrl}${safeReturnTo(returnTo)}`, cookies)
  } catch (err) {
    // Never echo IdP-supplied text: error_description is attacker-controllable.
    // A forged, replayed or mismatched callback (state, nonce, signature) is a
    // 400; an unreachable IdP or other server fault is a 500.
    const status = err instanceof CallbackError || err instanceof TokenError ? 400 : 500
    return json({ error: 'authentication_failed' }, status, planTransactionClear(secure))
  }
}

/** Reads a body as UTF-8, or returns null once it exceeds `limit` bytes. */
async function readBounded(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<string | null> {
  const reader = body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => {})
      return null
    }
    parts.push(value)
  }
  const all = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    all.set(part, offset)
    offset += part.byteLength
  }
  return new TextDecoder().decode(all)
}

interface LogoutForm {
  csrfToken: string | null
  returnTo: string | null
}

async function readLogoutForm(request: Request): Promise<LogoutForm | 'too_large'> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > MAX_LOGOUT_BODY_BYTES) return 'too_large'
  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase()
  const fromHeader = request.headers.get(CSRF_HEADER)
  if (type !== 'application/x-www-form-urlencoded' || request.body === null) {
    return { csrfToken: fromHeader, returnTo: null }
  }
  const text = await readBounded(request.body, MAX_LOGOUT_BODY_BYTES)
  if (text === null) return 'too_large'
  const form = new URLSearchParams(text)
  return { csrfToken: form.get(CSRF_FIELD) ?? fromHeader, returnTo: form.get('returnTo') }
}

async function logout(client: SSOJetClient, request: Request, url: URL): Promise<Response> {
  const appOrigin = client.config.appBaseUrl
  if (!isSameOriginRequest(request, appOrigin)) {
    return json({ error: 'forbidden' }, 403)
  }
  const form = await readLogoutForm(request)
  if (form === 'too_large') return json({ error: 'payload_too_large' }, 413)

  const jar = parseCookieHeader(request.headers.get('cookie'))
  const session = await sessionFromJar(client, jar)
  if (session && !(await verifyCsrfToken(form.csrfToken, session, client.config.sessionSecrets))) {
    return json({ error: 'invalid_csrf_token' }, 403)
  }

  const returnTo = safeReturnTo(form.returnTo ?? url.searchParams.get('returnTo'))
  const { redirectTo } = await client.logout({
    returnTo,
    ...(session?.idToken ? { idToken: session.idToken } : {}),
  })
  const secure = isSecure(client)
  // 303: the browser follows a POST with a GET.
  return redirect(
    redirectTo,
    [...planSessionClear(jar, secure), ...planTransactionClear(secure)],
    303,
  )
}

/** Strips a trailing slash so `/auth/login/` is `/auth/login`. */
export function normalizePath(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
}

/** True for the four routes the handler serves. */
export function isAuthPath(pathname: string): boolean {
  return (AUTH_PATHS as readonly string[]).includes(normalizePath(pathname))
}

const ALLOWED: Record<string, string> = {
  [LOGIN_PATH]: 'GET, HEAD',
  [CALLBACK_PATH]: 'GET, HEAD',
  [SESSION_PATH]: 'GET, HEAD',
  [LOGOUT_PATH]: 'POST',
}

/**
 * Serves `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout` and
 * `GET /auth/session` for one Web `Request`. Anything else is a 404 (unknown
 * path) or 405 (wrong method).
 */
export async function handleAuthRequest(
  client: SSOJetClient,
  request: Request,
  options: SSOJetOptions = {},
): Promise<Response> {
  const url = new URL(request.url)
  const path = normalizePath(url.pathname)
  const allow = ALLOWED[path]
  if (allow === undefined) return json({ error: 'not_found' }, 404)
  const method = request.method.toUpperCase()
  const isRead = method === 'GET' || method === 'HEAD'
  if (path === LOGOUT_PATH ? method !== 'POST' : !isRead) {
    return json({ error: 'method_not_allowed' }, 405, [], { Allow: allow })
  }
  switch (path) {
    case LOGIN_PATH:
      return login(client, url)
    case CALLBACK_PATH:
      return callback(client, request, url)
    case LOGOUT_PATH:
      return logout(client, request, url)
    default:
      return json(await sessionResponseFor(client, request), 200)
  }
}
