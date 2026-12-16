import { describe, expect, it } from 'vitest'
import { claimEquals, claimIncludes, toSessionResponse } from '../src/lib/claims'

const user = { sub: 'u', role: 'admin', groups: ['a', 'b'], scope: 'read write' }

describe('claims', () => {
  it('claimEquals compares strictly', () => {
    expect(claimEquals(user, 'role', 'admin')).toBe(true)
    expect(claimEquals(user, 'role', 'Admin')).toBe(false)
    expect(claimEquals(null, 'role', 'admin')).toBe(false)
  })

  it('claimIncludes reads arrays and space-separated strings', () => {
    expect(claimIncludes(user, 'groups', 'a', 'b')).toBe(true)
    expect(claimIncludes(user, 'groups', 'c')).toBe(false)
    expect(claimIncludes(user, 'scope', 'write')).toBe(true)
    expect(claimIncludes(user, 'role', 'x')).toBe(false)
    expect(claimIncludes(user, 'missing', 'x')).toBe(false)
    expect(claimIncludes({ sub: 'u', n: 5 }, 'n', 5)).toBe(false)
    expect(claimIncludes(null, 'groups', 'a')).toBe(false)
  })

  it('a session without a CSRF token is reported as signed out', () => {
    const session = { user, accessToken: 'a', idToken: 'i', expiresAt: 1 }
    expect(toSessionResponse(session, null)).toEqual({ isAuthenticated: false, user: null })
    expect(toSessionResponse(session, 't')).toMatchObject({ isAuthenticated: true, csrfToken: 't' })
  })
})
