# Security Policy

## Supported versions

Only the latest released version of `@ssojet/tanstack-start` receives security fixes.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use GitHub private vulnerability reporting:
<https://github.com/ssojet/ssojet-tanstack-start/security/advisories/new>

Include what you found, how to reproduce it, and the affected version. We aim to
acknowledge a report within 3 business days and will keep you updated until it is fixed.

## Scope

This package handles login cookies, redirects and the sign-out form. Reports about open
redirects, session fixation, cookie flags, token exposure (including through server
functions or the client bundle), or CSRF in the `/auth/*` routes (including
`POST /auth/logout`) are especially welcome.
Issues in the identity engine itself belong in
[`@ssojet/server-js`](https://github.com/ssojet/ssojet-server-js/security).

## What the package guarantees

- Authorization code flow with PKCE (S256), `state` and `nonce`; ID tokens are verified
  (RS256 signature, issuer, audience, expiry, nonce) by `@ssojet/server-js`; this package
  also refuses an ID token without `exp` or `iat`.
- The session is an encrypted (A256GCM) `HttpOnly`, `SameSite=Lax`, `Path=/` cookie, `Secure`
  whenever `APP_BASE_URL` is https. A new session is issued on every login. No token is
  ever sent to the browser: `getAuthState()` returns the profile and a CSRF token only.
- `returnTo` is confined to a path on the app; absolute, protocol-relative, backslash and
  percent-encoded variants fall back to `/`.
- `POST /auth/logout` requires a same-origin request and, when a session exists, a CSRF
  token bound to that session. `GET /auth/logout` answers 405.
- The client entry (`@ssojet/tanstack-start`) imports no server code; CI checks the
  package and the client bundle of a built TanStack Start app.
- `createSSOJet()` throws when the configuration is missing or the session key is
  shorter than 32 characters.

## What it does not do for you

- A `beforeLoad` check with `redirectToLogin()` only steers the browser. Data must be
  protected on the server: call `ssojet.requireUser()` in every server function and
  server route that returns private data.
- Server functions are protected from cross-site calls by TanStack Start's
  `createCsrfMiddleware`, which you add in `src/start.ts` (see the README).
