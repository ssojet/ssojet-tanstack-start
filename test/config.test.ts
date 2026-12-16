import { ConfigError } from '@ssojet/server-js'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  _resetClientCache,
  getClient,
  isSecure,
  processEnv,
  resolveConfigInput,
} from '../src/lib/config'
import { CLIENT_ID, CLIENT_SECRET, MOCK_DOMAIN, SESSION_KEY } from './support/mock-oidc'

const ENV = {
  SSOJET_DOMAIN: MOCK_DOMAIN,
  SSOJET_CLIENT_ID: CLIENT_ID,
  SSOJET_CLIENT_SECRET: CLIENT_SECRET,
  APP_BASE_URL: 'https://myapp.com',
  SSOJET_SESSION_ENCRYPTION_KEY: SESSION_KEY,
}

beforeEach(() => _resetClientCache())

describe('resolveConfigInput', () => {
  it('reads the SSOJET_* environment variables', () => {
    expect(resolveConfigInput({}, ENV)).toEqual({
      domain: MOCK_DOMAIN,
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      appBaseUrl: 'https://myapp.com',
      sessionSecrets: [SESSION_KEY],
    })
  })

  it('lets options win over the environment', () => {
    const input = resolveConfigInput(
      {
        domain: 'other.auth.ssojet.com',
        sessionSecrets: ['k'.repeat(20) + 'j'.repeat(20)],
        issuer: 'https://other.auth.ssojet.com/v1/',
        scope: 'openid',
        authorizationParams: { prompt: 'login' },
        clockToleranceSec: 5,
        sessionTtlSec: 60,
      },
      { ...ENV, SSOJET_ISSUER: 'ignored' },
    )
    expect(input).toMatchObject({
      domain: 'other.auth.ssojet.com',
      sessionSecrets: ['k'.repeat(20) + 'j'.repeat(20)],
      issuer: 'https://other.auth.ssojet.com/v1/',
      scope: 'openid',
      authorizationParams: { prompt: 'login' },
      clockToleranceSec: 5,
      sessionTtlSec: 60,
    })
  })

  it('reads SSOJET_ISSUER', () => {
    expect(resolveConfigInput({}, { ...ENV, SSOJET_ISSUER: 'https://x/' }).issuer).toBe(
      'https://x/',
    )
  })

  it('names every missing variable in one error', () => {
    expect(() => resolveConfigInput({}, {})).toThrow(
      'Missing SSOJet configuration: SSOJET_DOMAIN, SSOJET_CLIENT_ID, SSOJET_CLIENT_SECRET, APP_BASE_URL, SSOJET_SESSION_ENCRYPTION_KEY.',
    )
  })

  it('treats blank values as missing', () => {
    expect(() =>
      resolveConfigInput(
        { sessionSecrets: ['  '] },
        { ...ENV, SSOJET_SESSION_ENCRYPTION_KEY: ' ' },
      ),
    ).toThrow(/: SSOJET_SESSION_ENCRYPTION_KEY\./)
    expect(() => resolveConfigInput({}, { ...ENV, SSOJET_CLIENT_SECRET: '' })).toThrow(ConfigError)
  })

  it.each([
    ['not a URL', 'myapp.com'],
    ['another scheme', 'ftp://myapp.com'],
    ['a path', 'https://myapp.com/app'],
    ['a query', 'https://myapp.com/?x=1'],
    ['credentials', 'https://u:p@myapp.com'],
  ])('refuses APP_BASE_URL with %s', (_label, value) => {
    expect(() => resolveConfigInput({}, { ...ENV, APP_BASE_URL: value })).toThrow(ConfigError)
  })

  it('normalizes APP_BASE_URL to its origin', () => {
    expect(resolveConfigInput({}, { ...ENV, APP_BASE_URL: 'https://myapp.com/' }).appBaseUrl).toBe(
      'https://myapp.com',
    )
  })
})

describe('getClient', () => {
  it('fails fast on a short session secret', () => {
    expect(() => getClient({}, { ...ENV, SSOJET_SESSION_ENCRYPTION_KEY: 'short' })).toThrow(
      /at least 32 characters/,
    )
  })

  it('fails fast on a degenerate session secret', () => {
    expect(() => getClient({}, { ...ENV, SSOJET_SESSION_ENCRYPTION_KEY: 'a'.repeat(40) })).toThrow(
      ConfigError,
    )
  })

  it('memoizes one client per configuration', () => {
    const a = getClient({}, ENV)
    expect(getClient({}, ENV)).toBe(a)
    expect(getClient({ scope: 'openid' }, ENV)).not.toBe(a)
  })

  it('marks cookies Secure only on https', () => {
    expect(isSecure(getClient({}, ENV))).toBe(true)
    expect(isSecure(getClient({}, { ...ENV, APP_BASE_URL: 'http://localhost:3000' }))).toBe(false)
  })

  it('reads process.env by default', () => {
    expect(processEnv()).toBe(process.env)
  })
})
