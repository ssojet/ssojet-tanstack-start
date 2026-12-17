import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { clearDiscoveryCache, clearJwksCache } from '@ssojet/server-js'
import { toJSONAsync } from 'seroval'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_ORIGIN, Browser } from './support/browser'
import { installFetchRewrite } from './support/fetch-rewrite'
import {
  CLIENT_ID,
  CLIENT_SECRET,
  MOCK_DOMAIN,
  MOCK_ISSUER,
  SESSION_KEY,
  startMockOidc,
} from './support/mock-oidc'

// The test app (test/fixtures/app) is built by `vite build` with the TanStack
// Start plugin in the global setup, then served in-process by the built
// server entry's own `fetch`. SSOJet is the in-process mock OIDC provider,
// reached over HTTP.
const BUILD = fileURLToPath(new URL('./fixtures/app/dist/server/server.js', import.meta.url))
const ENV = {
  SSOJET_DOMAIN: MOCK_DOMAIN,
  SSOJET_CLIENT_ID: CLIENT_ID,
  SSOJET_CLIENT_SECRET: CLIENT_SECRET,
  APP_BASE_URL: APP_ORIGIN,
  SSOJET_SESSION_ENCRYPTION_KEY: SESSION_KEY,
}
Object.assign(process.env, ENV)

const idp = await startMockOidc()
const restoreFetch = installFetchRewrite(idp.url)
const server = (await import(BUILD)).default as { fetch: (request: Request) => Promise<Response> }
const handler = (request: Request) => server.fetch(request)

afterAll(async () => {
  restoreFetch()
  await idp.close()
})

let browser: Browser
beforeEach(() => {
  idp.reset()
  clearDiscoveryCache()
  clearJwksCache()
  browser = new Browser((request) => handler(request))
})

const app = (path: string) => `${APP_ORIGIN}${path}`

async function signIn(b: Browser = browser, returnTo = '/protected') {
  return b.navigate(app(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`))
}

async function session(b: Browser = browser) {
  const res = await b.request(app('/auth/session'))
  return (await res.json()) as {
    isAuthenticated: boolean
    user: { sub: string; email: string; claims: Record<string, unknown> } | null
    csrfToken?: string
  }
}

describe('login', () => {
  it('redirects to the SSOJet authorize endpoint with PKCE (S256), state and nonce', async () => {
    const res = await browser.request(app('/auth/login?returnTo=%2Fprotected'))
    expect(res.status).toBe(302)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const location = new URL(res.headers.get('location') as string)
    expect(`${location.origin}${location.pathname}`).toBe(`${MOCK_ISSUER}authorize`)
    const q = location.searchParams
    expect(q.get('response_type')).toBe('code')
    expect(q.get('client_id')).toBe(CLIENT_ID)
    expect(q.get('redirect_uri')).toBe(`${APP_ORIGIN}/auth/callback`)
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('code_challenge')).toMatch(/^[\w-]{43}$/)
    expect(q.get('state')).toMatch(/^[\w-]{43}$/)
    expect(q.get('nonce')).toMatch(/^[\w-]{43}$/)
  })

  it('sets the transaction cookie HttpOnly, Secure, SameSite=Lax, Path=/, 10 minutes', async () => {
    await browser.request(app('/auth/login'))
    expect(browser.setCookies).toHaveLength(1)
    expect(browser.setCookies[0]).toMatch(
      /^__ssojet_tx=[^;]+; Max-Age=600; Path=\/; HttpOnly; SameSite=Lax; Secure$/,
    )
  })

  it('forwards only allow-listed parameters to SSOJet', async () => {
    const res = await browser.request(
      app('/auth/login?login_hint=ada%40example.com&prompt=login&unknown=1'),
    )
    const q = new URL(res.headers.get('location') as string).searchParams
    expect(q.get('login_hint')).toBe('ada@example.com')
    expect(q.get('prompt')).toBe('login')
    expect(q.has('unknown')).toBe(false)
  })

  it('answers 404 for unknown /auth/* paths', async () => {
    expect((await browser.request(app('/auth/whatever'))).status).toBe(404)
  })
})

describe('full flow: login -> callback -> session -> logout', () => {
  it('signs in through the mock provider and lands on the page that asked', async () => {
    const { response, url, hops } = await browser.navigate(app('/protected'))
    expect(hops.map((h) => new URL(h.url).pathname)).toEqual([
      '/protected',
      '/auth/login',
      '/authorize',
      '/auth/callback',
      '/protected',
    ])
    expect(url).toBe(app('/protected'))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<p id="email">ada@example.com</p>')
    expect(idp.grants).toEqual(['authorization_code'])
  })

  it('stores the session in an encrypted HttpOnly, Secure, SameSite=Lax cookie and clears the transaction', async () => {
    await signIn()
    const fromCallback = browser.setCookies.slice(1)
    const sessionCookie = fromCallback.find((c) => c.startsWith('__ssojet_session='))
    expect(sessionCookie).toMatch(
      /^__ssojet_session=[^;]+; Max-Age=86400; Path=\/; HttpOnly; SameSite=Lax; Secure$/,
    )
    const value = decodeURIComponent((sessionCookie as string).split(';')[0]!.split('=')[1]!)
    expect(value.split('.')).toHaveLength(5)
    expect(value).not.toContain('ada@example.com')
    expect(fromCallback).toContainEqual(
      expect.stringMatching(/^__ssojet_tx=; Max-Age=0;.*HttpOnly/),
    )
    expect(browser.cookies.has('__ssojet_tx')).toBe(false)
  })

  it('reports the user and a CSRF token at /auth/session, and never a token', async () => {
    await signIn()
    const res = await browser.request(app('/auth/session'))
    expect(res.headers.get('cache-control')).toBe('no-store')
    const raw = await res.text()
    const body = JSON.parse(raw)
    expect(body.isAuthenticated).toBe(true)
    expect(body.user).toMatchObject({
      sub: 'user-1',
      email: 'ada@example.com',
      name: 'Ada Lovelace',
    })
    expect(body.csrfToken).toMatch(/^[\w-]{43}$/)
    expect(raw).not.toMatch(/at-|rt-|eyJ/)
  })

  it('server-renders the signed-in user and keeps tokens out of the page', async () => {
    await signIn()
    const html = await (await browser.navigate(app('/'))).response.text()
    expect(html).toContain('<p id="status">in:ada@example.com</p>')
    expect(html).not.toMatch(/\bat-[0-9a-f]{16}|\brt-[0-9a-f]{16}|eyJhbGci/)
    const me = await browser.request(app('/api/me'))
    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({ sub: 'user-1', email: 'ada@example.com' })
  })

  it('renders <SignOutButton> as a native form posting the CSRF token', async () => {
    await signIn()
    const { csrfToken } = await session()
    const html = await (await browser.navigate(app('/'))).response.text()
    expect(html).toContain('<form data-ssojet="sign-out" action="/auth/logout" method="post">')
    expect(html).toContain(`name="csrf_token" value="${csrfToken}"`)
    expect(html).toContain('name="returnTo" value="/bye"')
    expect(html).toMatch(/<button class="sign-out" type="submit">Leave<\/button>/)
  })

  it('logs out with the CSRF token: 303 to returnTo, cookies cleared, session gone', async () => {
    await signIn()
    const { csrfToken } = await session()
    const res = await browser.submitForm('/auth/logout', {
      csrf_token: csrfToken as string,
      returnTo: '/bye',
    })
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(app('/bye'))
    expect(res.headers.getSetCookie()).toContainEqual(
      expect.stringMatching(/^__ssojet_session=; Max-Age=0; Expires=Thu, 01 Jan 1970/),
    )
    expect(browser.cookies.has('__ssojet_session')).toBe(false)
    expect((await session()).isAuthenticated).toBe(false)
    expect((await browser.request(app('/api/me'))).status).toBe(401)
  })

  it('refreshes an expiring access token and adds the new cookie to the server route response', async () => {
    idp.behaviour.accessTokenTtlSec = 30 // inside the 60 s refresh window
    await signIn()
    const before = browser.cookieHeader()
    const res = await browser.request(app('/api/token'))
    expect(res.status).toBe(200)
    expect(idp.grants).toEqual(['authorization_code', 'refresh_token'])
    expect(res.headers.getSetCookie()).toContainEqual(
      expect.stringMatching(/^__ssojet_session=.+Secure$/),
    )
    expect(browser.cookieHeader()).not.toBe(before)
  })

  it('refreshes inside a server function and adds the cookie to its response', async () => {
    idp.behaviour.accessTokenTtlSec = 30
    await signIn()
    const before = browser.cookieHeader()
    const res = await callServerFn(browser, 'fetchToken')
    expect(res.status).toBe(200)
    expect(await res.text()).toMatch(/at-[0-9a-f]{16}/)
    expect(idp.grants).toEqual(['authorization_code', 'refresh_token'])
    expect(res.headers.getSetCookie()).toContainEqual(
      expect.stringMatching(/^__ssojet_session=.+HttpOnly; SameSite=Lax; Secure$/),
    )
    expect(browser.cookieHeader()).not.toBe(before)
  })
})

/** Calls a server function the way the browser's TanStack Start client does. */
async function callServerFn(b: Browser, name: string, data?: unknown) {
  let url = app(`/_serverFn/${name}_createServerFn_handler`)
  if (data !== undefined) {
    const payload = JSON.stringify(await toJSONAsync({ data }))
    url += `?payload=${encodeURIComponent(payload)}`
  }
  return b.request(url, {
    headers: {
      'x-tsr-serverFn': 'true',
      accept: 'application/json',
      origin: APP_ORIGIN,
      'sec-fetch-site': 'same-origin',
    },
  })
}

describe('protecting routes', () => {
  it('beforeLoad + redirectToLogin: a signed-out page load redirects to login with returnTo', async () => {
    const res = await browser.request(app('/protected?tab=2'))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('/auth/login?returnTo=%2Fprotected%3Ftab%3D2')
  })

  it('requireUser in a server function: a signed-out page load redirects to login', async () => {
    const res = await browser.request(app('/account?tab=2'))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('/auth/login?returnTo=%2Faccount%3Ftab%3D2')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('requireUser in a server function renders the page once signed in', async () => {
    const { response, url } = await browser.navigate(app('/account'))
    expect(url).toBe(app('/account'))
    expect(await response.text()).toContain('<p id="account">user-1</p>')
  })

  it('client-side navigation: the server function answers a document-reloading redirect', async () => {
    const res = await callServerFn(browser, 'requireUserFn', '/account?tab=2')
    expect(await res.json()).toEqual({
      href: '/auth/login?returnTo=%2Faccount%3Ftab%3D2',
      reloadDocument: true,
      statusCode: 307,
      isSerializedRedirect: true,
    })
  })

  it('guards data on the server, whatever the route does', async () => {
    const out = await callServerFn(browser, 'fetchSecret')
    const body = await out.text()
    expect(body).toContain('"isSerializedRedirect":true')
    expect(body).not.toContain('secret-for-')
    await signIn()
    const res = await callServerFn(browser, 'fetchSecret')
    expect(await res.text()).toContain('secret-for-user-1')
  })

  it('a server function returns the browser-safe auth state, never a token', async () => {
    await signIn()
    const res = await callServerFn(browser, 'fetchAuthState')
    const raw = await res.text()
    expect(raw).toContain('ada@example.com')
    expect(raw).not.toMatch(/\bat-[0-9a-f]{16}|\brt-[0-9a-f]{16}|eyJhbGci/)
  })

  it('refuses a cross-site server function call (TanStack Start CSRF middleware)', async () => {
    const res = await browser.request(app('/_serverFn/fetchAuthState_createServerFn_handler'), {
      headers: {
        'x-tsr-serverFn': 'true',
        origin: 'https://evil.com',
        'sec-fetch-site': 'cross-site',
      },
    })
    expect(res.status).toBe(403)
  })

  it('leaves public pages alone and renders <SignInButton> as a login link', async () => {
    const res = await browser.request(app('/'))
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('<p id="status">out</p>')
    expect(html).toContain(
      'href="/auth/login?login_hint=ada%40example.com&amp;returnTo=%2Fprotected"',
    )
  })

  it('answers 401 from getAccessToken when signed out', async () => {
    expect((await browser.request(app('/api/token'))).status).toBe(401)
  })
})

describe('callback attacks', () => {
  async function startAndGetAuthorize() {
    const res = await browser.request(app('/auth/login?returnTo=%2Fprotected'))
    return new URL(res.headers.get('location') as string)
  }

  it('rejects a state mismatch without calling the token endpoint', async () => {
    const authorize = await startAndGetAuthorize()
    const idpRes = await fetch(authorize, { redirect: 'manual' })
    const callback = new URL(idpRes.headers.get('location') as string)
    callback.searchParams.set('state', 'forged-state')
    const res = await browser.request(callback.toString())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'authentication_failed' })
    expect(idp.grants).toEqual([])
    expect(browser.cookies.has('__ssojet_session')).toBe(false)
    expect(browser.cookies.has('__ssojet_tx')).toBe(false)
  })

  it('rejects an ID token whose nonce does not match the login request', async () => {
    idp.behaviour.nonceOverride = 'replayed-nonce'
    const { response } = await signIn()
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'authentication_failed' })
    expect(browser.cookies.has('__ssojet_session')).toBe(false)
  })

  it('rejects an ID token signed by a key SSOJet does not publish', async () => {
    idp.behaviour.signWithForeignKey = true
    const { response } = await signIn()
    expect(response.status).toBe(400)
    expect(browser.cookies.has('__ssojet_session')).toBe(false)
  })

  for (const fault of [
    'wrong-iss',
    'wrong-aud',
    'expired',
    'no-exp',
    'no-iat',
    'not-yet-valid',
    'alg-none',
    'hs256',
  ] as const) {
    it(`rejects an ID token with fault ${fault}`, async () => {
      idp.behaviour.idTokenFault = fault
      const { response } = await signIn()
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'authentication_failed' })
      expect(browser.cookies.has('__ssojet_session')).toBe(false)
    })
  }

  const jwksFetches = () => idp.requests.filter((r) => r.path === '/.well-known/jwks.json').length

  /** Runs `fn` with the clock moved `ms` ahead (the JWKS refetch cooldown is 30 s). */
  async function later<T>(ms: number, fn: () => Promise<T>): Promise<T> {
    const real = Date.now.bind(Date)
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + ms)
    try {
      return await fn()
    } finally {
      spy.mockRestore()
    }
  }

  it('refetches the JWKS once for an unknown kid, then rejects the token', async () => {
    await signIn() // warms the JWKS cache
    const before = jwksFetches()
    idp.behaviour.idTokenFault = 'unknown-kid'
    const { response } = await later(31_000, () => signIn(new Browser(handler)))
    expect(response.status).toBe(400)
    expect(jwksFetches() - before).toBe(1)
  })

  it('does not refetch the JWKS again within the cooldown (rate limit)', async () => {
    await signIn()
    const before = jwksFetches()
    idp.behaviour.idTokenFault = 'unknown-kid'
    const { response } = await signIn(new Browser(handler))
    expect(response.status).toBe(400)
    expect(jwksFetches() - before).toBe(0)
  })

  it('accepts a token signed with a rotated key after one JWKS refetch', async () => {
    await signIn()
    const before = jwksFetches()
    idp.behaviour.rotated = true
    const { url } = await later(31_000, () => signIn(new Browser(handler)))
    expect(url).toBe(app('/protected'))
    expect(jwksFetches() - before).toBe(1)
  })

  it('rejects a callback without the transaction cookie (login CSRF)', async () => {
    const authorize = await startAndGetAuthorize()
    const idpRes = await fetch(authorize, { redirect: 'manual' })
    const fresh = new Browser((request) => handler(request))
    const res = await fresh.request(idpRes.headers.get('location') as string)
    expect(res.status).toBe(400)
    expect(fresh.cookies.has('__ssojet_session')).toBe(false)
  })

  it('never echoes IdP error text', async () => {
    await startAndGetAuthorize()
    const res = await browser.request(
      app(
        '/auth/callback?error=access_denied&error_description=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
      ),
    )
    expect(res.status).toBe(400)
    expect(await res.text()).toBe('{"error":"authentication_failed"}')
  })

  it('treats a tampered session cookie as signed out', async () => {
    await signIn()
    const c = browser.cookies.get('__ssojet_session')!
    browser.cookies.set('__ssojet_session', { ...c, value: `${c.value.slice(0, -4)}AAAA` })
    expect((await session()).isAuthenticated).toBe(false)
  })
})

describe('open redirects', () => {
  const hostile = [
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '\\\\evil.com',
    '/%2F%2Fevil.com',
    '/%5Cevil.com',
    '%2F%2Fevil.com',
    '/%252F%252Fevil.com',
    'javascript:alert(1)',
    '/%09/evil.com',
  ]

  for (const returnTo of hostile) {
    it(`login returnTo ${JSON.stringify(returnTo)} lands on /`, async () => {
      const { url } = await signIn(browser, returnTo)
      expect(url).toBe(app('/'))
    })
  }

  it('keeps a same-origin path with a query', async () => {
    const { url } = await signIn(browser, '/protected?x=1')
    expect(url).toBe(app('/protected?x=1'))
  })

  for (const returnTo of ['https://evil.com', '//evil.com', '/%2F%2Fevil.com']) {
    it(`logout returnTo ${JSON.stringify(returnTo)} lands on /`, async () => {
      await signIn()
      const { csrfToken } = await session()
      const res = await browser.submitForm('/auth/logout', {
        csrf_token: csrfToken as string,
        returnTo,
      })
      expect(res.status).toBe(303)
      expect(res.headers.get('location')).toBe(app('/'))
    })
  }
})

describe('logout CSRF', () => {
  it('refuses GET /auth/logout', async () => {
    await signIn()
    const res = await browser.request(app('/auth/logout'))
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
    expect((await session()).isAuthenticated).toBe(true)
  })

  it('refuses a same-origin POST without the CSRF token', async () => {
    await signIn()
    const res = await browser.submitForm('/auth/logout', {})
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'invalid_csrf_token' })
    expect(res.headers.getSetCookie()).toEqual([])
    expect((await session()).isAuthenticated).toBe(true)
  })

  it('refuses a wrong CSRF token', async () => {
    await signIn()
    const res = await browser.submitForm('/auth/logout', { csrf_token: 'x'.repeat(43) })
    expect(res.status).toBe(403)
    expect((await session()).isAuthenticated).toBe(true)
  })

  it("refuses another session's CSRF token", async () => {
    const other = new Browser((request) => handler(request))
    await signIn(other)
    const { csrfToken } = await session(other)
    await signIn()
    const res = await browser.submitForm('/auth/logout', { csrf_token: csrfToken as string })
    expect(res.status).toBe(403)
  })

  it('refuses a cross-site form post even with a valid token', async () => {
    await signIn()
    const { csrfToken } = await session()
    const res = await browser.submitForm(
      '/auth/logout',
      { csrf_token: csrfToken as string },
      'https://evil.com',
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
    expect((await session()).isAuthenticated).toBe(true)
  })

  it('refuses a cross-site post that hides its Origin', async () => {
    await signIn()
    const { csrfToken } = await session()
    const res = await browser.submitForm(
      '/auth/logout',
      { csrf_token: csrfToken as string },
      null,
      'cross-site',
    )
    expect(res.status).toBe(403)
  })

  it('accepts the token in the x-ssojet-csrf header (fetch)', async () => {
    await signIn()
    const { csrfToken } = await session()
    const res = await browser.request(app('/auth/logout'), {
      method: 'POST',
      headers: { origin: APP_ORIGIN, 'x-ssojet-csrf': csrfToken as string },
    })
    expect(res.status).toBe(303)
    expect((await session()).isAuthenticated).toBe(false)
  })
})

describe('configuration (fail fast)', () => {
  // TanStack Start loads the app's modules on the first request, so a
  // misconfigured server fails on that request, in a fresh process here.
  function serveOnce(overrides: Record<string, string>) {
    const env: Record<string, string | undefined> = { ...process.env, ...ENV, ...overrides }
    const script = `
      const server = (await import(${JSON.stringify(BUILD)})).default
      const res = await server.fetch(new Request('${APP_ORIGIN}/auth/session'))
      process.stdout.write(String(res.status))`
    return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      env,
      encoding: 'utf8',
    })
  }

  it('serves with a complete configuration', () => {
    expect(serveOnce({}).stdout).toBe('200')
  })

  it('refuses to serve without the client secret, naming the variable', () => {
    const run = serveOnce({ SSOJET_CLIENT_SECRET: '' })
    expect(run.stdout).toBe('500')
    expect(run.stderr).toContain('Missing SSOJet configuration: SSOJET_CLIENT_SECRET.')
  })

  it('refuses to serve without any SSOJet configuration', () => {
    const run = serveOnce({
      SSOJET_DOMAIN: '',
      SSOJET_CLIENT_ID: '',
      SSOJET_CLIENT_SECRET: '',
      APP_BASE_URL: '',
      SSOJET_SESSION_ENCRYPTION_KEY: '',
    })
    expect(run.stdout).toBe('500')
    expect(run.stderr).toContain(
      'SSOJET_DOMAIN, SSOJET_CLIENT_ID, SSOJET_CLIENT_SECRET, APP_BASE_URL, SSOJET_SESSION_ENCRYPTION_KEY',
    )
  })

  it('refuses to serve with a session key shorter than 32 characters', () => {
    const run = serveOnce({ SSOJET_SESSION_ENCRYPTION_KEY: 'too-short' })
    expect(run.stdout).toBe('500')
    expect(run.stderr).toContain('at least 32 characters')
  })
})
