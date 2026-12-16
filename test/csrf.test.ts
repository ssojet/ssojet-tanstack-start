import type { SessionData } from '@ssojet/server-js'
import { describe, expect, it } from 'vitest'
import {
  csrfTokenFor,
  isSameOriginRequest,
  timingSafeEqual,
  verifyCsrfToken,
} from '../src/lib/csrf'

const SECRET_A = `${'a'.repeat(16)}${'b'.repeat(16)}c`
const SECRET_B = `${'z'.repeat(16)}${'y'.repeat(16)}x`

function session(user: Partial<SessionData['user']> = {}): SessionData {
  return {
    user: { sub: 'user-1', nonce: 'n-1', iat: 1700000000, ...user },
    accessToken: 'at',
    idToken: 'id',
    expiresAt: 0,
  }
}

describe('CSRF token', () => {
  it('is a 43-character base64url HMAC, stable for one session', async () => {
    const t1 = await csrfTokenFor(session(), [SECRET_A])
    expect(t1).toMatch(/^[\w-]{43}$/)
    expect(await csrfTokenFor(session(), [SECRET_A])).toBe(t1)
  })

  it('changes with the login (nonce, iat), the user and the secret', async () => {
    const base = await csrfTokenFor(session(), [SECRET_A])
    for (const other of [
      await csrfTokenFor(session({ nonce: 'n-2' }), [SECRET_A]),
      await csrfTokenFor(session({ iat: 1700000001 }), [SECRET_A]),
      await csrfTokenFor(session({ sub: 'user-2' }), [SECRET_A]),
      await csrfTokenFor(session(), [SECRET_B]),
    ]) {
      expect(other).not.toBe(base)
    }
  })

  it('works for a session without a nonce or iat', async () => {
    const s = session({ nonce: undefined, iat: undefined })
    expect(await verifyCsrfToken(await csrfTokenFor(s, [SECRET_A]), s, [SECRET_A])).toBe(true)
  })

  it('verifies under any configured secret (rotation)', async () => {
    const old = await csrfTokenFor(session(), [SECRET_B])
    expect(await verifyCsrfToken(old, session(), [SECRET_A, SECRET_B])).toBe(true)
    expect(await verifyCsrfToken(old, session(), [SECRET_A])).toBe(false)
  })

  it('rejects missing, empty, oversized and wrong tokens', async () => {
    const s = session()
    for (const bad of [undefined, null, '', 'x'.repeat(200), 'x'.repeat(43)]) {
      expect(await verifyCsrfToken(bad, s, [SECRET_A])).toBe(false)
    }
  })

  it('needs a secret', () => {
    expect(() => csrfTokenFor(session(), [])).toThrow(TypeError)
  })

  it('compares strings safely', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true)
    expect(timingSafeEqual('abc', 'abd')).toBe(false)
    expect(timingSafeEqual('abc', 'abcd')).toBe(false)
  })
})

describe('isSameOriginRequest', () => {
  const APP = 'https://myapp.com'
  const req = (headers: Record<string, string>) =>
    new Request(`${APP}/auth/logout`, { method: 'POST', headers })

  it('accepts the app origin', () => {
    expect(isSameOriginRequest(req({ origin: APP }), APP)).toBe(true)
  })

  it.each(['https://evil.com', 'null', 'http://myapp.com', 'https://myapp.com.evil.com'])(
    'refuses Origin %s',
    (origin) => {
      expect(isSameOriginRequest(req({ origin }), APP)).toBe(false)
    },
  )

  it('falls back to Sec-Fetch-Site when there is no Origin', () => {
    expect(isSameOriginRequest(req({ 'sec-fetch-site': 'same-origin' }), APP)).toBe(true)
    for (const site of ['cross-site', 'same-site', 'none']) {
      expect(isSameOriginRequest(req({ 'sec-fetch-site': site }), APP)).toBe(false)
    }
  })

  it('lets a non-browser client through (the token is still checked)', () => {
    expect(isSameOriginRequest(req({}), APP)).toBe(true)
  })
})
