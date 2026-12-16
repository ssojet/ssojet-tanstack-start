<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://ssojet.com/images/logo-white.png">
    <source media="(prefers-color-scheme: light)" srcset="https://ssojet.com/images/logo-black.png">
    <img alt="SSOJet" src="https://ssojet.com/images/logo-black.png" width="220">
  </picture>

# @ssojet/tanstack-start

**SSOJet login for TanStack Start**

Add enterprise SSO (OpenID Connect) to a TanStack Start app: one server route, server-function helpers and React components.

<p>
  <a href="https://www.npmjs.com/package/@ssojet/tanstack-start"><img src="https://img.shields.io/npm/v/%40ssojet%2Ftanstack-start" alt="Release"></a>
  <a href="https://www.npmjs.com/package/@ssojet/tanstack-start"><img src="https://img.shields.io/npm/dm/%40ssojet%2Ftanstack-start" alt="Downloads"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
</p>

<a href="https://ssojet.com/docs">Documentation</a> -
<a href="#features">Features</a> -
<a href="#quick-start">Getting Started</a> -
<a href="#api-reference">API Reference</a> -
<a href="#reporting-issues">Feedback</a>
</div>

---

`@ssojet/tanstack-start` is a thin adapter over
[`@ssojet/server-js`](https://github.com/ssojet/ssojet-server-js), the SSOJet
OpenID Connect engine. It uses only Web `Request`/`Response`, so it runs wherever
TanStack Start runs: Node, Cloudflare Workers, Bun, Deno, Vercel, Netlify.

## Features

- The four standard routes from one server route: `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout`, `GET /auth/session`
- Authorization code flow with PKCE (S256), `state` and `nonce`, ID token verification (all in server-js)
- Encrypted `HttpOnly` cookie session. No token ever reaches the browser
- `requireUser()`, `getUser()`, `getAuthState()`, `getAccessToken()` for server functions, server routes and SSR
- `redirectToLogin()` for `beforeLoad`; `<SSOJetProvider>`, `useUser()`, `<SignInButton>`, `<SignOutButton>` that work before hydration
- CSRF-protected logout, open-redirect-safe `returnTo`, fail-fast configuration
- A client entry with no server code in it, checked in CI against a real built app

## Requirements

- **TanStack Start 1.170 or newer (1.x), TanStack Router 1.170 or newer.** Tested with
  `@tanstack/react-start` 1.170.1 and `@tanstack/react-router` 1.171.0. TanStack Start's
  APIs still change between minor releases (in 1.170 the server-function input method is
  `validator()`; some earlier 1.x releases called it `inputValidator()`), so the versions
  are pinned in development and CI also runs the tests against the latest release. Older
  1.x releases are not supported.
- React 18.2+ or 19
- Node.js 22.12+ (TanStack Start's own minimum)
- An SSOJet application (OIDC) with `${APP_BASE_URL}/auth/callback` registered as a redirect URI

## Quick Start

### 1. Install and configure

```bash
npm install @ssojet/tanstack-start
```

```bash
# .env
SSOJET_DOMAIN=your-tenant.auth.ssojet.com
SSOJET_CLIENT_ID=...
SSOJET_CLIENT_SECRET=...
APP_BASE_URL=http://localhost:3000
# At least 32 characters. Generate one with: openssl rand -base64 32
SSOJET_SESSION_ENCRYPTION_KEY=...
```

The names are the same as in every other SSOJet server SDK.

### 2. Create the integration (server only)

```ts
// src/lib/ssojet.server.ts
import { createSSOJet } from '@ssojet/tanstack-start/server'

// Throws, naming what is missing, if the configuration is incomplete.
export const ssojet = createSSOJet()
```

The `.server.ts` suffix keeps the module out of the client bundle (TanStack Start's import
protection refuses it there).

### 3. Add the auth route

```ts
// src/routes/auth/$.ts
import { createFileRoute } from '@tanstack/react-router'
import { ssojet } from '../../lib/ssojet.server'

export const Route = createFileRoute('/auth/$')({
  server: { handlers: ssojet.handlers }, // GET login, callback, session; POST logout
})
```

### 4. Server functions and the session in the UI

```ts
// src/lib/auth.functions.ts
import { createServerFn } from '@tanstack/react-start'
import { ssojet } from './ssojet.server'

/** The user (no tokens) and the logout CSRF token. */
export const fetchAuthState = createServerFn({ method: 'GET' }).handler(() =>
  ssojet.getAuthState(),
)
```

```tsx
// src/routes/__root.tsx
import { SSOJetProvider } from '@ssojet/tanstack-start'
import { createRootRoute, Outlet } from '@tanstack/react-router'
import { fetchAuthState } from '../lib/auth.functions'

export const Route = createRootRoute({
  beforeLoad: async () => ({ auth: await fetchAuthState() }),
  component: () => (
    <SSOJetProvider auth={Route.useRouteContext().auth}>
      <Outlet />
    </SSOJetProvider>
  ),
  // shellComponent, head ... as usual
})
```

Protect server functions from cross-site calls with TanStack Start's CSRF middleware:

```ts
// src/start.ts
import { createCsrfMiddleware, createStart } from '@tanstack/react-start'

const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

export const startInstance = createStart(() => ({ requestMiddleware: [csrfMiddleware] }))
```

### 5. Protect pages and data

Guard the route in `beforeLoad`, and guard the data on the server:

```ts
// src/lib/auth.functions.ts (continued)
export const fetchDashboard = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await ssojet.requireUser() // redirects to login when signed out
  return { email: String(user.email) }
})
```

```tsx
// src/routes/dashboard.tsx
import { redirectToLogin, SignOutButton } from '@ssojet/tanstack-start'
import { createFileRoute } from '@tanstack/react-router'
import { fetchDashboard } from '../lib/auth.functions'

export const Route = createFileRoute('/dashboard')({
  beforeLoad: ({ context, location }) => {
    if (!context.auth.user) throw redirectToLogin(location.href)
  },
  loader: () => fetchDashboard(),
  component: Dashboard,
})

function Dashboard() {
  const { email } = Route.useLoaderData()
  return (
    <>
      <p>Signed in as {email}</p>
      <SignOutButton />
    </>
  )
}
```

Or let the server decide, in one server function, with the page to come back to:

```ts
import { toSessionUser } from '@ssojet/tanstack-start/server'

export const requireUserFn = createServerFn({ method: 'GET' })
  .validator((returnTo: string) => returnTo)
  .handler(async ({ data }) => toSessionUser(await ssojet.requireUser({ returnTo: data })))

// in the route
beforeLoad: async ({ location }) => ({ user: await requireUserFn({ data: location.href }) })
```

```tsx
// src/routes/index.tsx
import { SignInButton, useUser } from '@ssojet/tanstack-start'

function Home() {
  const user = useUser()
  return user ? <p>Hello {user.name}</p> : <SignInButton returnTo="/dashboard" />
}
```

## How it works

```
Browser -> /auth/login -> SSOJet (your IdP) -> /auth/callback -> encrypted cookie -> your server functions
```

1. `GET /auth/login?returnTo=/x` stores a short-lived encrypted transaction cookie (state, nonce, PKCE verifier) and redirects to SSOJet.
2. SSOJet redirects to `/auth/callback`. The state is checked, the code exchanged, the ID token verified (signature, issuer, audience, expiry, nonce), and a new session sealed into an `HttpOnly` cookie.
3. Server functions, server routes and SSR read the session from the cookie of the current request. `requireUser()` and `redirectToLogin()` throw a TanStack Router redirect with `reloadDocument: true`: `/auth/login` is a server route, so even a client-side navigation loads it as a document. A server function's redirect reaches the client router intact.
4. `<SignOutButton>` posts a native form with a CSRF token to `/auth/logout`, which clears the cookies and redirects.

## API Reference

### Server entry: `@ssojet/tanstack-start/server`

`createSSOJet(options?, env?)` returns:

| Member | Description |
|---|---|
| `handlers` | `{ GET, POST }` for the `/auth/$` server route |
| `handleAuth(request)` | The same routes for any Web `Request` (custom server entry, request middleware) |
| `getUser(request?)` | Verified ID-token claims, or `null` |
| `requireUser({ returnTo?, request? })` | Claims, or throws a redirect to `/auth/login`. `returnTo` default: the requested page for SSR and server routes, `/` for a server function called from the browser (pass `location.href`) |
| `getAuthState(request?)` | `{ user, csrfToken }`, browser-safe, for a server function the root route calls |
| `getSession(request?)` | Full session or `null`. Contains tokens: never return it from a server function |
| `getAccessToken()` | The access token. An expiring one is refreshed and the new cookie added to the current response. Throws a `401` Response when signed out |
| `client` | The underlying `SSOJetClient` |

`request` defaults to the current TanStack Start request (`getRequest()`), so these work
inside server functions, server route handlers and middleware without arguments. Outside a
request they throw an error that says so.

Also exported: `toSessionUser(claims)` (the browser-safe user), `claimEquals(user, claim, value)`,
`claimIncludes(user, claim, ...values)`, `safeReturnTo(value)`, and the error classes
`SSOJetError`, `ConfigError`, `CallbackError`, `SessionError`, `TokenError`.

### Client entry: `@ssojet/tanstack-start`

Never imports server code, `@ssojet/server-js` or `@tanstack/react-start/server`.

| Export | Description |
|---|---|
| `<SSOJetProvider auth={...}>` | Takes `getAuthState()` from your root route |
| `useUser()` | `{ sub, email, name, claims }` or `null` |
| `useSSOJet()` | `{ user, csrfToken, isAuthenticated }` |
| `<SignInButton>` | `<a href="/auth/login?...">`. Props: `returnTo` (default: current page), `connectionId`, `loginHint`, `params`, plus any anchor attribute |
| `<SignOutButton>` | Native `<form method="post" action="/auth/logout">` with the CSRF token. Props: `returnTo` (default `/`), `csrfToken` (default: from the provider), plus any button attribute |
| `redirectToLogin(returnTo?, options?)` | A redirect to throw from `beforeLoad` or a loader |
| `loginUrl(options)` | The `/auth/login?...` URL, for your own links |

`<SignInButton>` is a plain `<a>`, not `<Link>`, and `<SignOutButton>` a plain form: both
routes end in redirects that must load as full documents.

`user.claims` is typed as JSON (`JsonValue`), so the user passes TanStack Start's
serialization checks when returned from a server function.

### Routes

| Route | Description |
|---|---|
| `GET /auth/login` | Starts a login. Query: `returnTo`, plus any `forwardLoginParams` |
| `GET /auth/callback` | Finishes it. Any failure answers `400 {"error":"authentication_failed"}` (500 when SSOJet is unreachable); IdP error text is never echoed |
| `POST /auth/logout` | Form fields `csrf_token` and `returnTo` (or the `x-ssojet-csrf` header). `303` to `returnTo` |
| `GET /auth/session` | Always `200` JSON, never cached, never tokens: `{ isAuthenticated, user, expiresAt, csrfToken }` |

### Options

`createSSOJet(options, env = process.env)`. Options win over the environment.

| Option | Environment variable | |
|---|---|---|
| `domain` | `SSOJET_DOMAIN` | Tenant host |
| `clientId` | `SSOJET_CLIENT_ID` | |
| `clientSecret` | `SSOJET_CLIENT_SECRET` | |
| `appBaseUrl` | `APP_BASE_URL` | Public origin. The callback is `${APP_BASE_URL}/auth/callback` |
| `sessionSecrets` (array: first encrypts, all decrypt) | `SSOJET_SESSION_ENCRYPTION_KEY` | At least 32 characters |
| `issuer` | `SSOJET_ISSUER` | Only when your tokens' `iss` differs from `https://<domain>/` |
| `scope` | | Default `openid profile email offline_access` |
| `authorizationParams` | | Static parameters for every login |
| `forwardLoginParams` | | `/auth/login` query parameters copied to SSOJet. Default none |
| `sessionTtlSec`, `clockToleranceSec` | | Default one day, 60 s |

### Cloudflare Workers and other runtimes without `process.env`

Pass the bindings as `env`:

```ts
// src/lib/ssojet.server.ts
import { env } from 'cloudflare:workers'
import { createSSOJet } from '@ssojet/tanstack-start/server'

export const ssojet = createSSOJet({}, env)
```

## Per-customer login

SSOJet routes a login with `connection_id` (one customer's identity provider) or
`login_hint` (the user's email; routed by domain). Allow-list them:

```ts
export const ssojet = createSSOJet({ forwardLoginParams: ['connection_id', 'login_hint'] })
```

```tsx
<SignInButton loginHint="ada@acme.com">Continue with SSO</SignInButton>
<SignInButton connectionId="YOUR_CONNECTION_ID">Sign in with Acme</SignInButton>
```

Only list parameters you are happy for any visitor to set.

## Security notes

- `beforeLoad` runs in the browser on client-side navigations: a check there steers the
  user, it does not protect data. Call `ssojet.requireUser()` in every server function and
  server route that returns private data.
- Never return `getSession()` or `getUser()` claims you have not reviewed from a server
  function: the first contains tokens. Return `getAuthState()` or `toSessionUser(user)`.
- Logout is a `POST` with a CSRF token: a third-party page cannot sign your users out.
  The token is an HMAC of the session's subject and login nonce under your session key,
  so it changes with every login and needs no storage. Cross-site posts are refused by
  `Origin` before the token is checked.
- Add TanStack Start's `createCsrfMiddleware` for server functions (step 4).
- Cookies are `__ssojet_session` (chunked as `__ssojet_session.N` when large) and
  `__ssojet_tx` (10 minutes), all `HttpOnly; SameSite=Lax; Path=/`, plus `Secure` on https.
- Keep `createSSOJet()` in a `*.server.ts` module so it never reaches the client bundle.
- The routes must live at `/auth/*` and `APP_BASE_URL` must be an origin (no router `basepath` yet).

## Logout

SSOJet does not advertise an `end_session_endpoint` today, so `/auth/logout` clears the
cookies and redirects to `returnTo`; the SSOJet session survives. Once SSOJet adds the
endpoint, full RP-initiated logout (with `id_token_hint`) starts working with no change here.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Missing SSOJet configuration: ...` | Set the named environment variables, or pass `env`. TanStack Start loads your modules on the first request, so the error appears in the server log then |
| `Each session secret must be at least 32 characters` | Use `openssl rand -base64 32` |
| `SSOJet: no request` | You called a helper outside a server function, server route or SSR; pass the `Request` |
| Type error: `user.claims` "may not be serializable" | Return `getAuthState()` / `toSessionUser()`, not the raw `UserClaims` |
| Callback returns `{"error":"authentication_failed"}` | Cookies blocked, login expired, or wrong callback URL. Check `${APP_BASE_URL}/auth/callback` is registered |
| Logout answers 403 | Post `csrf_token` from `getAuthState()` from the same origin. Use `<SignOutButton>` inside `<SSOJetProvider>` |

## Related SDKs

[`@ssojet/server-js`](https://github.com/ssojet/ssojet-server-js) (core),
[`@ssojet/nextjs`](https://github.com/ssojet/ssojet-nextjs),
[`@ssojet/react-router`](https://github.com/ssojet/ssojet-react-router),
[`@ssojet/react`](https://github.com/ssojet/ssojet-react).

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md).

## Reporting issues

Open an issue at <https://github.com/ssojet/ssojet-tanstack-start/issues>. For security problems
see [SECURITY.md](./SECURITY.md) and do not file a public issue.

## License

MIT
