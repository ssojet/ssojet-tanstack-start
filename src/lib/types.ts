import type { SessionData, UserClaims } from '@ssojet/server-js'

/**
 * SSOJet configuration. Every field is optional: anything omitted is read from
 * the environment (`SSOJET_DOMAIN`, `SSOJET_CLIENT_ID`, `SSOJET_CLIENT_SECRET`,
 * `APP_BASE_URL`, `SSOJET_SESSION_ENCRYPTION_KEY`, `SSOJET_ISSUER`). Explicit
 * values always win.
 */
export interface SSOJetOptions {
  /** Tenant host, e.g. "acme.auth.ssojet.com". */
  domain?: string
  clientId?: string
  clientSecret?: string
  /** Public origin of the app, e.g. "https://myapp.com". The callback is `<appBaseUrl>/auth/callback`. */
  appBaseUrl?: string
  /** One or more session encryption keys (at least 32 characters). The first encrypts, all decrypt. */
  sessionSecrets?: string[]
  /** The exact `iss` of your tokens. Leave unset unless SSOJet told you otherwise. */
  issuer?: string
  scope?: string
  /** Static authorization parameters merged into every login request. */
  authorizationParams?: Record<string, string>
  /**
   * Query parameters of `/auth/login` that are copied to the authorization
   * request. Default: none (fail closed). Only list parameters any visitor
   * may set, for example `['connection_id', 'login_hint']`.
   */
  forwardLoginParams?: string[]
  clockToleranceSec?: number
  sessionTtlSec?: number
}

/** A JSON value. ID-token claims are JSON, so they cross a server function as is. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

/** The browser-safe view of the signed-in user. Never contains a token. */
export interface SessionUser {
  sub: string
  email: string | null
  name: string | null
  /** Verified ID-token claims minus protocol claims (iss, aud, exp, iat, nonce...). */
  claims: { [claim: string]: JsonValue }
}

/**
 * Body of `GET /auth/session`. The same shape as every SSOJet adapter, plus
 * `csrfToken`, which a sign-out form must post back to `/auth/logout`.
 */
export type SessionResponse =
  | { isAuthenticated: true; user: SessionUser; expiresAt: number; csrfToken: string }
  | { isAuthenticated: false; user: null }

export type { SessionData, UserClaims }

/**
 * The browser-safe session a root route loads (`getAuthState()`): the user
 * without tokens, and the CSRF token a sign-out form must post.
 */
export type AuthState = { user: SessionUser; csrfToken: string } | { user: null; csrfToken: null }
