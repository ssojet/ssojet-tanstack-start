import { describe, expect, it } from 'vitest'
import { safeReturnTo } from '../src/lib/return-to'

describe('safeReturnTo', () => {
  it.each([
    '/',
    '/dashboard',
    '/a/b?x=1&y=2#frag',
    '/search?q=%25',
    '/caf%C3%A9',
    '/a%2Fb',
    '/100%',
  ])('keeps the same-origin path %j', (value) => {
    expect(safeReturnTo(value)).toBe(value)
  })

  it.each([
    ['absolute https', 'https://evil.com'],
    ['absolute http', 'http://evil.com/path'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data scheme', 'data:text/html,hi'],
    ['protocol-relative', '//evil.com'],
    ['triple slash', '///evil.com'],
    ['backslash', '/\\evil.com'],
    ['double backslash', '\\\\evil.com'],
    ['backslash later', '/ok\\..\\evil'],
    ['relative', 'dashboard'],
    ['encoded slashes', '/%2F%2Fevil.com'],
    ['encoded slash, lowercase', '/%2f%2fevil.com'],
    ['encoded slash after one slash', '/%2Fevil.com'],
    ['encoded backslash', '/%5Cevil.com'],
    ['fully encoded', '%2F%2Fevil.com'],
    ['double encoded', '/%252F%252Fevil.com'],
    ['triple encoded', '/%25252F%25252Fevil.com'],
    ['tab', '/\t/evil.com'],
    ['encoded tab', '/%09/evil.com'],
    ['newline', '/a\nb'],
    ['encoded CR', '/a%0Db'],
    ['DEL', '/a\x7fb'],
    ['NUL', '/a%00b'],
    ['encoded slash with stray percent', '/%2F%2Fevil.com%'],
    ['empty', ''],
  ])('rejects %s', (_label, value) => {
    expect(safeReturnTo(value)).toBe('/')
  })

  it('rejects non-strings and over-long values', () => {
    expect(safeReturnTo(undefined)).toBe('/')
    expect(safeReturnTo(null)).toBe('/')
    expect(safeReturnTo(42)).toBe('/')
    expect(safeReturnTo(`/${'a'.repeat(2048)}`)).toBe('/')
  })

  it('refuses a value that keeps decoding to something new', () => {
    expect(safeReturnTo('/%2525252525252F')).toBe('/')
  })

  it('uses the given fallback', () => {
    expect(safeReturnTo('//evil.com', '/home')).toBe('/home')
  })
})
