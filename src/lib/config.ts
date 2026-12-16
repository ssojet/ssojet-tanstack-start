import { ConfigError, SSOJetClient, type SSOJetConfigInput } from '@ssojet/server-js'
import type { SSOJetOptions } from './types'

export type EnvRecord = Record<string, string | undefined>

/** The process environment where there is one (Node, Bun, Deno), else empty. */
export function processEnv(): EnvRecord {
  return (typeof process !== 'undefined' && process.env ? process.env : {}) as EnvRecord
}

function nonEmpty(value: string | undefined): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/**
 * Merges explicit options with the environment into the shape SSOJetClient
 * wants. Options win. Missing values throw one ConfigError naming every
 * missing environment variable; a weak or short session secret is refused by
 * server-js when the client is built.
 */
export function resolveConfigInput(
  options: SSOJetOptions,
  env: EnvRecord = processEnv(),
): SSOJetConfigInput {
  const domain = nonEmpty(options.domain) ?? nonEmpty(env.SSOJET_DOMAIN)
  const clientId = nonEmpty(options.clientId) ?? nonEmpty(env.SSOJET_CLIENT_ID)
  const clientSecret = nonEmpty(options.clientSecret) ?? nonEmpty(env.SSOJET_CLIENT_SECRET)
  const appBaseUrl = nonEmpty(options.appBaseUrl) ?? nonEmpty(env.APP_BASE_URL)
  const issuer = nonEmpty(options.issuer) ?? nonEmpty(env.SSOJET_ISSUER)
  const fromOptions = (options.sessionSecrets ?? []).filter((s) => nonEmpty(s) !== undefined)
  const envSecret = nonEmpty(env.SSOJET_SESSION_ENCRYPTION_KEY)
  const sessionSecrets =
    fromOptions.length > 0 ? fromOptions : envSecret !== undefined ? [envSecret] : []

  const missing: string[] = []
  if (!domain) missing.push('SSOJET_DOMAIN')
  if (!clientId) missing.push('SSOJET_CLIENT_ID')
  if (!clientSecret) missing.push('SSOJET_CLIENT_SECRET')
  if (!appBaseUrl) missing.push('APP_BASE_URL')
  if (sessionSecrets.length === 0) missing.push('SSOJET_SESSION_ENCRYPTION_KEY')
  if (!domain || !clientId || !clientSecret || !appBaseUrl || missing.length > 0) {
    throw new ConfigError(
      `Missing SSOJet configuration: ${missing.join(', ')}. Set them as environment variables or pass them as options.`,
    )
  }

  let origin: URL
  try {
    origin = new URL(appBaseUrl)
  } catch (cause) {
    throw new ConfigError('APP_BASE_URL must be an absolute URL, e.g. https://myapp.com', {
      cause,
    })
  }
  if (origin.protocol !== 'https:' && origin.protocol !== 'http:') {
    throw new ConfigError('APP_BASE_URL must use https: (or http: for local development)')
  }
  if (origin.pathname !== '/' || origin.search || origin.hash || origin.username) {
    throw new ConfigError(
      'APP_BASE_URL must be an origin only (no path, query, fragment or credentials): the routes live at /auth/*',
    )
  }

  return {
    domain,
    clientId,
    clientSecret,
    appBaseUrl: origin.origin,
    sessionSecrets,
    ...(issuer ? { issuer } : {}),
    ...(options.scope ? { scope: options.scope } : {}),
    ...(options.authorizationParams ? { authorizationParams: options.authorizationParams } : {}),
    ...(options.clockToleranceSec !== undefined
      ? { clockToleranceSec: options.clockToleranceSec }
      : {}),
    ...(options.sessionTtlSec !== undefined ? { sessionTtlSec: options.sessionTtlSec } : {}),
  }
}

let cached: { key: string; client: SSOJetClient } | undefined

/**
 * Builds and memoizes one SSOJetClient per distinct resolved configuration.
 * Throws ConfigError at once when the configuration is missing or unsafe.
 */
export function getClient(options: SSOJetOptions, env?: EnvRecord): SSOJetClient {
  const input = resolveConfigInput(options, env)
  const key = JSON.stringify(input)
  if (!cached || cached.key !== key) {
    cached = { key, client: new SSOJetClient(input) }
  }
  return cached.client
}

/** Test-only: drop the memoized client. */
export function _resetClientCache(): void {
  cached = undefined
}

/** Cookies get `Secure` whenever the app's public origin is https. */
export function isSecure(client: SSOJetClient): boolean {
  return client.config.appBaseUrl.startsWith('https:')
}
