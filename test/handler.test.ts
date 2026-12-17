import { clearDiscoveryCache, clearJwksCache, type SSOJetClient } from '@ssojet/server-js'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { toSessionUser } from '../src/lib/claims'
import { _resetClientCache, getClient } from '../src/lib/config'
import { parseCookieHeader, planSessionWrite } from '../src/lib/cookies'
import {
  accessTokenFor,
  handleAuthRequest,
  isAuthPath,
  sessionResponseFor,
} from '../src/lib/handler'
import type { SSOJetOptions } from '../src/lib/types'
import { installFetchRewrite, MOCK_ISSUER } from './support/fetch-rewrite'
import {
  CLIENT_ID,
  CLIENT_SECRET,
  MOCK_DOMAIN,
  type MockOidc,
  SESSION_KEY,
  startMockOidc,
} from './support/mock-oidc'

const APP = 'https://myapp.com'
const OPTIONS: SSOJetOptions = {
  domain: MOCK_DOMAIN,
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  appBaseUrl: APP,
  sessionSecrets: [SESSION_KEY],
}

let idp: MockOidc
let restore: () => void
let client: SSOJetClient

beforeAll(async () => {
  idp = await startMockOidc()
  restore = installFetchRewrite(idp.url)
})
afterAll(async () => {
  restore()
  await idp.close()
})
beforeEach(() => {
  idp.reset()
  clearDiscoveryCache()
  clearJwksCache()
  _resetClientCache()
  client = getClient(OPTIONS)
})

function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .filter((c) => !/Max-Age=0/.test(c))
    .map((c) => c.split(';')[0])
    .join('; ')
}

function call(path: string, init: RequestInit = {}, options = OPTIONS): Promise<Response> {
  return handleAuthRequest(getClient(options), new Request(`${APP}${path}`, init), options)
}

async function signIn(returnTo = '/home', options = OPTIONS) {
  const login = await call(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`, {}, options)
  const authorize = await fetch(login.headers.get('location') as string, { redirect: 'manual' })
  const cb = new URL(authorize.headers.get('location') as string)
  const res = await call(
    `${cb.pathname}${cb.search}`,
    { headers: { cookie: cookiesFrom(login) } },
    options,
  )
  return { res, cookie: cookiesFrom(res) }
}

async function csrf(cookie: string): Promise<string> {
  const body = await (await call('/auth/session', { headers: { cookie } })).json()
  return body.csrfToken
}

function logout(cookie: string, body: string, headers: Record<string, string> = {}) {
  return call('/auth/logout', {
    method: 'POST',
    headers: {
      cookie,
      origin: APP,
      'content-type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    body,
  })
}

describe('routing', () => {
  it('knows its four paths, with or without a trailing slash', () => {
    for (const p of ['/auth/login', '/auth/callback/', '/auth/logout', '/auth/session']) {
      expect(isAuthPath(p)).toBe(true)
    }
    expect(isAuthPath('/auth/other')).toBe(false)
    expect(isAuthPath('/')).toBe(false)
  })

  it('answers 404 for other paths', async () => {
    const res = await call('/auth/nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it('answers 405 with Allow for the wrong method', async () => {
    expect((await call('/auth/session', { method: 'DELETE' })).headers.get('allow')).toBe(
      'GET, HEAD',
    )
    expect((await call('/auth/logout')).status).toBe(405)
    expect((await call('/auth/logout', { method: 'PUT' })).status).toBe(405)
  })

  it('serves HEAD like GET', async () => {
    expect((await call('/auth/session', { method: 'HEAD' })).status).toBe(200)
  })
})

describe('login and callback', () => {
  it('completes the code flow and redirects to the sanitized returnTo', async () => {
    const { res, cookie } = await signIn('/home?tab=1')
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`${APP}/home?tab=1`)
    expect(cookie).toMatch(/^__ssojet_session=/)
  })

  it('forwards exactly the allow-listed login parameters', async () => {
    const res = await call(
      '/auth/login?connection_id=c1&connection=acme&organization=org_1&login_hint=a%40b.co&prompt=login&redirect_uri=https%3A%2F%2Fevil.com&absent=1',
    )
    const q = new URL(res.headers.get('location') as string).searchParams
    expect(q.get('connection_id')).toBe('c1')
    expect(q.get('connection')).toBe('acme')
    expect(q.get('organization')).toBe('org_1')
    expect(q.get('login_hint')).toBe('a@b.co')
    expect(q.get('prompt')).toBe('login')
    expect(q.get('redirect_uri')).not.toBe('https://evil.com')
    expect(q.has('absent')).toBe(false)
  })

  it('URL-encodes forwarded login parameter values', async () => {
    const res = await call('/auth/login?login_hint=a%2Bx%40b.co%26prompt%3Dnone')
    const location = res.headers.get('location') as string
    expect(location).toContain('login_hint=a%2Bx%40b.co%26prompt%3Dnone')
    const q = new URL(location).searchParams
    expect(q.get('login_hint')).toBe('a+x@b.co&prompt=none')
    expect(q.has('prompt')).toBe(false)
  })

  for (const fault of ['no-exp', 'no-iat'] as const) {
    it(`refuses an ID token without ${fault.slice(3)} (server-js checks it only when present)`, async () => {
      idp.behaviour.idTokenFault = fault
      const { res } = await signIn()
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'authentication_failed' })
      expect(res.headers.getSetCookie().some((c) => c.startsWith('__ssojet_session='))).toBe(false)
    })
  }

  it('omits Secure on http (local development)', async () => {
    const res = await call('/auth/login', {}, { ...OPTIONS, appBaseUrl: 'http://localhost:3000' })
    expect(res.headers.getSetCookie()[0]).not.toContain('Secure')
  })

  it('answers 500 (not 400) when SSOJet cannot be reached during the callback', async () => {
    const login = await call('/auth/login')
    const authorize = await fetch(login.headers.get('location') as string, { redirect: 'manual' })
    const cb = new URL(authorize.headers.get('location') as string)
    clearDiscoveryCache()
    restore()
    restore = installFetchRewrite('http://127.0.0.1:1')
    try {
      const res = await call(`${cb.pathname}${cb.search}`, {
        headers: { cookie: cookiesFrom(login) },
      })
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'authentication_failed' })
    } finally {
      restore()
      restore = installFetchRewrite(idp.url)
    }
  })

  it('splits a large session into chunked cookies and reads it back', async () => {
    idp.behaviour.claims = { groups: Array.from({ length: 300 }, (_, i) => `group-${i}`) }
    const { cookie } = await signIn()
    expect(cookie).toMatch(/__ssojet_session\.0=.*__ssojet_session\.1=/)
    const body = await (await call('/auth/session', { headers: { cookie } })).json()
    expect(body.isAuthenticated).toBe(true)
    expect(body.user.claims.groups).toHaveLength(300)
  })
})

describe('session', () => {
  it('is signed out without a cookie', async () => {
    const req = new Request(`${APP}/auth/session`)
    expect(await sessionResponseFor(client, req)).toEqual({ isAuthenticated: false, user: null })
  })

  it('treats a tampered cookie as signed out', async () => {
    const req = new Request(`${APP}/auth/session`, { headers: { cookie: '__ssojet_session=junk' } })
    expect((await sessionResponseFor(client, req)).isAuthenticated).toBe(false)
  })

  it('builds the browser view field by field', () => {
    expect(
      toSessionUser({ sub: 's', email: 5, name: null, nonce: 'n', access_token: 'x', role: 'r' }),
    ).toEqual({
      sub: 's',
      email: null,
      name: null,
      claims: { sub: 's', email: 5, name: null, role: 'r' },
    })
  })
})

describe('logout', () => {
  it('clears the session and redirects with 303', async () => {
    const { cookie } = await signIn()
    const res = await logout(cookie, `csrf_token=${await csrf(cookie)}&returnTo=%2Fbye`)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(`${APP}/bye`)
    expect(res.headers.getSetCookie().every((c) => c.includes('Max-Age=0'))).toBe(true)
  })

  it('also clears chunked session cookies', async () => {
    idp.behaviour.claims = { groups: Array.from({ length: 300 }, (_, i) => `group-${i}`) }
    const { cookie } = await signIn()
    const res = await logout(cookie, `csrf_token=${await csrf(cookie)}`)
    const cleared = res.headers.getSetCookie().map((c) => c.split('=')[0])
    expect(cleared).toEqual(
      expect.arrayContaining(['__ssojet_session', '__ssojet_session.0', '__ssojet_session.1']),
    )
  })

  it('takes returnTo from the query when the form has none', async () => {
    const res = await call('/auth/logout?returnTo=%2Fq', {
      method: 'POST',
      headers: { origin: APP },
    })
    expect(res.headers.get('location')).toBe(`${APP}/q`)
  })

  it('needs no token when there is no session, but still checks the origin', async () => {
    expect((await call('/auth/logout', { method: 'POST' })).status).toBe(303)
    expect(
      (await call('/auth/logout', { method: 'POST', headers: { origin: 'https://evil.com' } }))
        .status,
    ).toBe(403)
  })

  it('ignores a token sent in a JSON body (only forms and the header count)', async () => {
    const { cookie } = await signIn()
    const res = await call('/auth/logout', {
      method: 'POST',
      headers: { cookie, origin: APP, 'content-type': 'application/json' },
      body: JSON.stringify({ csrf_token: await csrf(cookie) }),
    })
    expect(res.status).toBe(403)
  })

  it('refuses an oversized body (declared or streamed)', async () => {
    const { cookie } = await signIn()
    const big = `csrf_token=${'x'.repeat(10_000)}`
    expect((await logout(cookie, big, { 'content-length': String(big.length) })).status).toBe(413)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 4; i++) controller.enqueue(new TextEncoder().encode('x'.repeat(4096)))
        controller.close()
      },
    })
    const res = await handleAuthRequest(
      client,
      new Request(`${APP}/auth/logout`, {
        method: 'POST',
        headers: { cookie, origin: APP, 'content-type': 'application/x-www-form-urlencoded' },
        body: stream,
        duplex: 'half',
      } as RequestInit),
      OPTIONS,
    )
    expect(res.status).toBe(413)
  })

  it('uses RP-initiated logout with id_token_hint when SSOJet advertises it', async () => {
    idp.behaviour.endSession = true
    const { cookie } = await signIn()
    const res = await logout(cookie, `csrf_token=${await csrf(cookie)}`)
    const location = new URL(res.headers.get('location') as string)
    expect(`${location.origin}${location.pathname}`).toBe(`${MOCK_ISSUER}oidc/logout`)
    expect(location.searchParams.get('post_logout_redirect_uri')).toBe(`${APP}/`)
    expect(location.searchParams.get('id_token_hint')).toMatch(/^eyJ/)
  })
})

describe('accessTokenFor', () => {
  it('returns null without a session', async () => {
    expect(await accessTokenFor(client, new Request(APP))).toBeNull()
  })

  it('returns the current token without rewriting cookies', async () => {
    const { cookie } = await signIn()
    const result = await accessTokenFor(client, new Request(APP, { headers: { cookie } }))
    expect(result?.accessToken).toMatch(/^at-/)
    expect(result?.setCookies).toEqual([])
  })

  it('refreshes an expiring token and returns the new cookie', async () => {
    idp.behaviour.accessTokenTtlSec = 10
    const { cookie } = await signIn()
    const result = await accessTokenFor(client, new Request(APP, { headers: { cookie } }))
    expect(idp.grants).toEqual(['authorization_code', 'refresh_token'])
    expect(result?.setCookies[0]).toMatch(/^__ssojet_session=.+HttpOnly; SameSite=Lax; Secure$/)
  })
})

describe('cookies', () => {
  it('parses quoted values and keeps the first of duplicate names', () => {
    expect(parseCookieHeader('a="x%20y"; a=2; =bad; b')).toEqual({ a: 'x y' })
    expect(parseCookieHeader('c=%E0%A4%A')).toEqual({ c: '%E0%A4%A' })
    expect(parseCookieHeader(null)).toEqual({})
  })

  it('deletes stale chunks when a session shrinks to one cookie', () => {
    const ops = planSessionWrite(
      'small',
      { '__ssojet_session.0': 'a', '__ssojet_session.1': 'b' },
      {
        secure: true,
        ttlSec: 60,
      },
    )
    expect(ops.map((o) => [o.name, o.maxAge])).toEqual([
      ['__ssojet_session', 60],
      ['__ssojet_session.0', 0],
      ['__ssojet_session.1', 0],
    ])
  })

  it('deletes the single cookie and surplus chunks when a session grows', () => {
    const ops = planSessionWrite(
      'x'.repeat(4000),
      { __ssojet_session: 'a', '__ssojet_session.5': 'z' },
      {
        secure: false,
        ttlSec: 60,
      },
    )
    expect(ops.map((o) => [o.name, o.maxAge])).toEqual([
      ['__ssojet_session', 0],
      ['__ssojet_session.0', 60],
      ['__ssojet_session.1', 60],
      ['__ssojet_session.5', 0],
    ])
  })
})
