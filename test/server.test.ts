import { ConfigError, clearDiscoveryCache, clearJwksCache } from '@ssojet/server-js'
import { isRedirect } from '@tanstack/react-router'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { _resetClientCache } from '../src/lib/config'
import { createSSOJet, requestReturnTo } from '../src/server'
import { installFetchRewrite } from './support/fetch-rewrite'
import {
  CLIENT_ID,
  CLIENT_SECRET,
  MOCK_DOMAIN,
  type MockOidc,
  SESSION_KEY,
  startMockOidc,
} from './support/mock-oidc'

// Stand-in for TanStack Start's request context: the request being served and
// the headers its response helpers append. The flow tests use the real one.
const start = vi.hoisted(() => ({
  request: undefined as Request | undefined,
  appended: [] as Array<[string, string]>,
}))
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => {
    if (!start.request) throw new Error('No StartEvent found in AsyncLocalStorage.')
    return start.request
  },
  appendResponseHeader: (name: string, value: string) => {
    start.appended.push([name, value])
  },
}))

const APP = 'https://myapp.com'
const ENV = {
  SSOJET_DOMAIN: MOCK_DOMAIN,
  SSOJET_CLIENT_ID: CLIENT_ID,
  SSOJET_CLIENT_SECRET: CLIENT_SECRET,
  APP_BASE_URL: APP,
  SSOJET_SESSION_ENCRYPTION_KEY: SESSION_KEY,
}

let idp: MockOidc
let restore: () => void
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
  start.request = undefined
  start.appended.length = 0
})

function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .filter((c) => !/Max-Age=0/.test(c))
    .map((c) => c.split(';')[0])
    .join('; ')
}

async function signedIn(ssojet = createSSOJet({}, ENV)) {
  const login = await ssojet.handlers.GET({ request: new Request(`${APP}/auth/login`) })
  const authorize = await fetch(login.headers.get('location') as string, { redirect: 'manual' })
  const cb = await ssojet.handlers.GET({
    request: new Request(authorize.headers.get('location') as string, {
      headers: { cookie: cookiesFrom(login) },
    }),
  })
  return { ssojet, cookie: cookiesFrom(cb) }
}

const page = (path: string, cookie?: string) =>
  new Request(`${APP}${path}`, cookie ? { headers: { cookie } } : {})

async function thrown(p: Promise<unknown>): Promise<Response> {
  try {
    await p
  } catch (err) {
    if (err instanceof Response) return err
    throw err
  }
  throw new Error('expected a thrown Response')
}

describe('createSSOJet', () => {
  it('fails fast on missing configuration', () => {
    expect(() => createSSOJet({}, {})).toThrow(ConfigError)
    expect(() => createSSOJet({}, {})).toThrow(/SSOJET_DOMAIN/)
  })

  it('fails fast on a short session key', () => {
    expect(() => createSSOJet({}, { ...ENV, SSOJET_SESSION_ENCRYPTION_KEY: 'short' })).toThrow(
      /at least 32 characters/,
    )
  })

  it('lets options win over the environment', () => {
    const ssojet = createSSOJet({ appBaseUrl: 'http://localhost:5173' }, ENV)
    expect(ssojet.client.config.appBaseUrl).toBe('http://localhost:5173')
  })

  it('reads process.env when no env is given', () => {
    const saved = { ...process.env }
    Object.assign(process.env, ENV)
    try {
      expect(createSSOJet().client.config.domain).toBe(MOCK_DOMAIN)
    } finally {
      for (const k of Object.keys(ENV)) delete process.env[k]
      Object.assign(process.env, saved)
    }
  })

  it('serves logout through handlers.POST', async () => {
    const { ssojet, cookie } = await signedIn()
    const { csrfToken } = await ssojet.getAuthState(page('/', cookie))
    const res = await ssojet.handlers.POST({
      request: new Request(`${APP}/auth/logout`, {
        method: 'POST',
        headers: {
          cookie,
          origin: APP,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: `csrf_token=${csrfToken}`,
      }),
    })
    expect(res.status).toBe(303)
  })

  it('handleAuth serves the routes for custom servers', async () => {
    const ssojet = createSSOJet({}, ENV)
    const res = await ssojet.handleAuth(page('/auth/session'))
    expect(await res.json()).toEqual({ isAuthenticated: false, user: null })
  })
})

describe('session helpers', () => {
  it('getAuthState is browser-safe and carries the CSRF token', async () => {
    const { ssojet, cookie } = await signedIn()
    const state = await ssojet.getAuthState(page('/', cookie))
    expect(state.user).toMatchObject({ sub: 'user-1', email: 'ada@example.com' })
    expect(state.csrfToken).toMatch(/^[\w-]{43}$/)
    expect(JSON.stringify(state)).not.toMatch(/at-|rt-|eyJ/)
    expect(await ssojet.getAuthState(page('/'))).toEqual({ user: null, csrfToken: null })
  })

  it('getSession and getUser read the cookie', async () => {
    const { ssojet, cookie } = await signedIn()
    expect((await ssojet.getSession(page('/', cookie)))?.accessToken).toMatch(/^at-/)
    expect((await ssojet.getUser(page('/', cookie)))?.sub).toBe('user-1')
    expect(await ssojet.getUser(page('/'))).toBeNull()
    start.request = page('/', cookie)
    expect((await ssojet.getUser())?.sub).toBe('user-1')
    expect((await ssojet.getAuthState()).user?.sub).toBe('user-1')
  })
})

async function thrownRedirect(p: Promise<unknown>) {
  try {
    await p
  } catch (err) {
    if (isRedirect(err)) return err
    throw err
  }
  throw new Error('expected a thrown redirect')
}

describe('requireUser', () => {
  it('returns the user when signed in (explicit request or Start context)', async () => {
    const { ssojet, cookie } = await signedIn()
    expect((await ssojet.requireUser({ request: page('/x', cookie) })).sub).toBe('user-1')
    start.request = page('/x', cookie)
    expect((await ssojet.requireUser()).sub).toBe('user-1')
  })

  it('throws a document-reloading redirect to login with the page as returnTo', async () => {
    const ssojet = createSSOJet({}, ENV)
    start.request = page('/reports?year=2026')
    const r = await thrownRedirect(ssojet.requireUser())
    expect(r.options.href).toBe('/auth/login?returnTo=%2Freports%3Fyear%3D2026')
    expect(r.options.reloadDocument).toBe(true)
    expect(r.headers.get('cache-control')).toBe('no-store')
  })

  it('uses an explicit returnTo, made safe', async () => {
    const ssojet = createSSOJet({}, ENV)
    start.request = page('/x')
    expect((await thrownRedirect(ssojet.requireUser({ returnTo: '/y?z=1' }))).options.href).toBe(
      '/auth/login?returnTo=%2Fy%3Fz%3D1',
    )
    for (const hostile of ['https://evil.com', '//evil.com', '/%2F%2Fevil.com']) {
      expect((await thrownRedirect(ssojet.requireUser({ returnTo: hostile }))).options.href).toBe(
        '/auth/login?returnTo=%2F',
      )
    }
  })

  it('returns to / from a browser server function call without returnTo', async () => {
    const ssojet = createSSOJet({}, ENV)
    start.request = new Request(`${APP}/_serverFn/abc`, { headers: { 'x-tsr-serverFn': 'true' } })
    expect((await thrownRedirect(ssojet.requireUser())).options.href).toBe(
      '/auth/login?returnTo=%2F',
    )
  })

  it('explains where to call it from outside a Start request', async () => {
    const ssojet = createSSOJet({}, ENV)
    await expect(ssojet.requireUser()).rejects.toThrow(/inside a server function/)
    await expect(ssojet.getUser()).rejects.toThrow(/inside a server function/)
  })
})

describe('requestReturnTo', () => {
  it.each([
    ['/reports', '/reports'],
    ['/reports?y=1', '/reports?y=1'],
    ['/', '/'],
  ])('%s -> %s', (input, expected) => {
    expect(requestReturnTo(new Request(`${APP}${input}`))).toBe(expected)
  })
})

describe('getAccessToken', () => {
  it('throws a 401 Response when signed out', async () => {
    const ssojet = createSSOJet({}, ENV)
    start.request = page('/')
    const res = await thrown(ssojet.getAccessToken())
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorized' })
  })

  it('returns the token and sets no cookie when it is still fresh', async () => {
    const { ssojet, cookie } = await signedIn()
    start.request = page('/', cookie)
    expect(await ssojet.getAccessToken()).toMatch(/^at-/)
    expect(start.appended).toEqual([])
  })

  it('refreshes and appends the new session cookie to the response', async () => {
    idp.behaviour.accessTokenTtlSec = 5
    const { ssojet, cookie } = await signedIn()
    start.request = page('/', cookie)
    await ssojet.getAccessToken()
    expect(start.appended).toHaveLength(1)
    expect(start.appended[0]?.[0]).toBe('set-cookie')
    expect(start.appended[0]?.[1]).toMatch(/^__ssojet_session=.+Secure$/)
  })

  it('throws a 401 Response when the token expired and cannot be refreshed', async () => {
    idp.behaviour.accessTokenTtlSec = 5
    const { ssojet, cookie } = await signedIn()
    start.request = page('/', cookie)
    // The refresh token is single use at the mock: spend it, then replay the old cookie.
    await ssojet.getAccessToken()
    const res = await thrown(ssojet.getAccessToken())
    expect(res.status).toBe(401)
  })

  it('lets other failures through', async () => {
    idp.behaviour.accessTokenTtlSec = 5
    const { ssojet, cookie } = await signedIn()
    start.request = page('/', cookie)
    restore()
    restore = installFetchRewrite('http://127.0.0.1:1')
    clearDiscoveryCache()
    try {
      await expect(ssojet.getAccessToken()).rejects.not.toBeInstanceOf(Response)
    } finally {
      restore()
      restore = installFetchRewrite(idp.url)
    }
  })
})
