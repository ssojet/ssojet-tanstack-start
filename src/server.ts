import type { SessionData, SSOJetClient, UserClaims } from '@ssojet/server-js'
import { TokenError } from '@ssojet/server-js'
import { redirect } from '@tanstack/react-router'
import { appendResponseHeader, getRequest } from '@tanstack/react-start/server'
import { toSessionUser } from './lib/claims'
import { type EnvRecord, getClient } from './lib/config'
import {
  accessTokenFor,
  csrfTokenForSession,
  handleAuthRequest,
  sessionFromRequest,
} from './lib/handler'
import { safeReturnTo } from './lib/return-to'
import type { AuthState, SSOJetOptions } from './lib/types'
import { loginUrl } from './url'

export type { SessionData, UserClaims } from '@ssojet/server-js'
export {
  CallbackError,
  ConfigError,
  SessionError,
  SSOJetError,
  TokenError,
} from '@ssojet/server-js'
export { claimEquals, claimIncludes, toSessionUser } from './lib/claims'
export type { EnvRecord } from './lib/config'
export { safeReturnTo } from './lib/return-to'
export type {
  AuthState,
  JsonValue,
  SessionResponse,
  SessionUser,
  SSOJetOptions,
} from './lib/types'

/** The context a TanStack Start server route handler receives (only `request` is used). */
export interface HandlerContext {
  request: Request
}

/** A server route handler: `({ request }) => Response`. */
export type AuthHandler = (ctx: HandlerContext) => Promise<Response>

export interface RequireUserOptions {
  /**
   * Where to come back to after login: a path on this app (anything else is
   * replaced by `/`). Pass the route's `location.href` when calling from a
   * server function. Default: the current request's path and query for a page
   * or server route request, `/` for a server function call.
   */
  returnTo?: string
  /** The request to read. Default: the current TanStack Start request. */
  request?: Request
}

/** What `createSSOJet()` returns. Create it once, in a server-only module. */
export interface SSOJet {
  /**
   * The `server.handlers` of the `/auth/$` route: `GET` serves `/auth/login`,
   * `/auth/callback` and `/auth/session`, `POST` serves `/auth/logout`.
   */
  readonly handlers: { GET: AuthHandler; POST: AuthHandler }
  /** Serves any of the four routes for a Web Request (for custom servers or middleware). */
  handleAuth: (request: Request) => Promise<Response>
  /**
   * The decrypted session, or null. It contains tokens: never return it from
   * a server function. Use `getUser()` or `getAuthState()` for the browser.
   */
  getSession: (request?: Request) => Promise<SessionData | null>
  /** The verified ID-token claims of the signed-in user, or null. Server-side use. */
  getUser: (request?: Request) => Promise<UserClaims | null>
  /**
   * The user's claims, or throws a TanStack Router redirect to `/auth/login`
   * (a full-document navigation) that brings the user back afterwards. Call it
   * in every server function and server route that reads private data.
   */
  requireUser: (options?: RequireUserOptions) => Promise<UserClaims>
  /**
   * The browser-safe session: the user (no tokens) and the CSRF token
   * `<SignOutButton>` posts. Return it from a server function and pass it to
   * `<SSOJetProvider auth={...}>`.
   */
  getAuthState: (request?: Request) => Promise<AuthState>
  /**
   * A valid access token, for calling your APIs from the server. An expiring
   * token is refreshed and the new session cookie is added to the current
   * response. Throws a 401 Response when signed out. Needs a TanStack Start
   * request context (a server function, server route or SSR).
   */
  getAccessToken: () => Promise<string>
  /** The underlying @ssojet/server-js client. */
  readonly client: SSOJetClient
}

const SIGNED_OUT: AuthState = { user: null, csrfToken: null }

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: 'unauthorized' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

/** The current TanStack Start request, with an error that says where to call from. */
function currentRequest(request?: Request): Request {
  if (request) return request
  try {
    return getRequest()
  } catch (cause) {
    throw new Error(
      'SSOJet: no request. Call this inside a server function, a server route handler or a ' +
        'loader during SSR, or pass the Request explicitly.',
      { cause },
    )
  }
}

/** True for a server function call made by the browser (`/_serverFn/...`). */
function isServerFnRequest(request: Request): boolean {
  return request.headers.get('x-tsr-serverfn') === 'true'
}

/** The page a request is for, or `/` when it is a server function call. */
export function requestReturnTo(request: Request): string {
  if (isServerFnRequest(request)) return '/'
  const url = new URL(request.url)
  return `${url.pathname}${url.search}`
}

/**
 * Creates the SSOJet integration. Options win; anything omitted is read from
 * `env` (default `process.env`): `SSOJET_DOMAIN`, `SSOJET_CLIENT_ID`,
 * `SSOJET_CLIENT_SECRET`, `APP_BASE_URL`, `SSOJET_SESSION_ENCRYPTION_KEY`.
 *
 * Throws a ConfigError at once when the configuration is missing or the
 * session key is shorter than 32 characters, so a misconfigured server fails
 * at startup rather than on the first login.
 *
 * ```ts
 * // src/lib/ssojet.server.ts
 * import { createSSOJet } from '@ssojet/tanstack-start/server'
 * export const ssojet = createSSOJet()
 * ```
 */
export function createSSOJet(options: SSOJetOptions = {}, env?: EnvRecord): SSOJet {
  // Validate eagerly: fail fast.
  const client = getClient(options, env)
  const current = () => getClient(options, env)

  const handleAuth = (request: Request) => handleAuthRequest(current(), request, options)
  const getSession = (request?: Request) => sessionFromRequest(current(), currentRequest(request))
  const getUser = async (request?: Request) => (await getSession(request))?.user ?? null
  const handler: AuthHandler = ({ request }) => handleAuth(request)

  return {
    client,
    handlers: { GET: handler, POST: handler },
    handleAuth,
    getSession,
    getUser,

    async requireUser(opts = {}) {
      const request = currentRequest(opts.request)
      const user = await getUser(request)
      if (user) return user
      const returnTo = safeReturnTo(opts.returnTo ?? requestReturnTo(request))
      // /auth/login is a server route that redirects to SSOJet: the browser
      // must load it as a document, not as a client-side navigation.
      throw redirect({
        href: loginUrl({ returnTo }),
        reloadDocument: true,
        headers: { 'Cache-Control': 'no-store' },
      })
    },

    async getAuthState(request) {
      const session = await getSession(request)
      if (!session) return SIGNED_OUT
      return {
        user: toSessionUser(session.user),
        csrfToken: await csrfTokenForSession(current(), session),
      }
    },

    async getAccessToken() {
      const request = currentRequest()
      let result: Awaited<ReturnType<typeof accessTokenFor>>
      try {
        result = await accessTokenFor(current(), request)
      } catch (cause) {
        if (cause instanceof TokenError) throw unauthorized()
        throw cause
      }
      if (!result) throw unauthorized()
      for (const cookie of result.setCookies) appendResponseHeader('set-cookie', cookie)
      return result.accessToken
    },
  }
}
