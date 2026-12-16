import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { MOCK_ISSUER } from './fetch-rewrite'

export { MOCK_DOMAIN, MOCK_ISSUER } from './fetch-rewrite'
export const CLIENT_ID = 'client-abc'
export const CLIENT_SECRET = 'secret-xyz'
/** Test-only session key (41 characters, not a real secret). */
export const SESSION_KEY = 'test-only-session-key-0123456789abcdefgh'

interface PendingCode {
  clientId: string
  redirectUri: string
  nonce: string
  codeChallenge: string
}

/** Knobs a test can turn to make the provider misbehave. */
export interface MockOidcBehaviour {
  /** Claims added to (or overriding) every ID token. */
  claims: Record<string, unknown>
  /** Put this nonce in the ID token instead of the one from the request. */
  nonceOverride: string | undefined
  /** Sign the ID token with a key that is not in the JWKS. */
  signWithForeignKey: boolean
  /** Access token lifetime in seconds. */
  accessTokenTtlSec: number
  /** Advertise an end_session_endpoint in discovery. */
  endSession: boolean
  /** Break the ID token in one way (see IdTokenFault). */
  idTokenFault: IdTokenFault | undefined
  /** Publish a second key (kid k2) in the JWKS and sign with it: a key rotation. */
  rotated: boolean
}

/** Ways to break an ID token, each of which the relying party must reject. */
export type IdTokenFault =
  | 'wrong-iss'
  | 'wrong-aud'
  | 'expired'
  | 'no-exp'
  | 'no-iat'
  | 'not-yet-valid'
  | 'alg-none'
  | 'hs256'
  | 'unknown-kid'

export interface MockOidc {
  /** Where the provider listens, e.g. http://127.0.0.1:41234 */
  url: string
  behaviour: MockOidcBehaviour
  /** Every request received, in order. */
  requests: Array<{ method: string; path: string }>
  /** Token-endpoint grants received (authorization_code, refresh_token). */
  grants: string[]
  reset(): void
  close(): Promise<void>
}

const DEFAULTS: MockOidcBehaviour = {
  claims: {},
  nonceOverride: undefined,
  signWithForeignKey: false,
  accessTokenTtlSec: 3600,
  endSession: false,
  idTokenFault: undefined,
  rotated: false,
}

function sha256url(value: string): string {
  return createHash('sha256').update(value).digest('base64url')
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

function send(res: ServerResponse, status: number, body: unknown, headers = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

/**
 * An in-process OpenID Connect provider for tests: discovery, JWKS, an
 * authorize endpoint that signs the user in at once, and a token endpoint
 * that checks client authentication, the redirect URI and PKCE (S256), and
 * issues RS256 ID tokens carrying the request's nonce.
 */
export async function startMockOidc(): Promise<MockOidc> {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true })
  const foreign = await generateKeyPair('RS256')
  const next = await generateKeyPair('RS256', { extractable: true })
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }
  const jwk2 = { ...(await exportJWK(next.publicKey)), kid: 'k2', alg: 'RS256', use: 'sig' }
  const codes = new Map<string, PendingCode>()
  const refreshTokens = new Set<string>()

  const mock: MockOidc = {
    url: '',
    behaviour: { ...DEFAULTS, claims: {} },
    requests: [],
    grants: [],
    reset() {
      mock.behaviour = { ...DEFAULTS, claims: {} }
      mock.requests.length = 0
      mock.grants.length = 0
    },
    close: async () => {},
  }

  async function idToken(nonce: string): Promise<string> {
    const now = Math.floor(Date.now() / 1000)
    const fault = mock.behaviour.idTokenFault
    const payload: Record<string, unknown> = {
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      ...mock.behaviour.claims,
      nonce: mock.behaviour.nonceOverride ?? nonce,
      iss: fault === 'wrong-iss' ? 'https://evil.example/' : MOCK_ISSUER,
      aud: fault === 'wrong-aud' ? 'someone-else' : CLIENT_ID,
      sub: 'user-1',
      iat: now,
      exp: fault === 'expired' ? now - 3600 : now + 3600,
    }
    if (fault === 'no-exp') delete payload.exp
    if (fault === 'no-iat') delete payload.iat
    if (fault === 'not-yet-valid') payload.nbf = now + 3600
    if (fault === 'alg-none') {
      const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
      return `${part({ alg: 'none', kid: 'k1' })}.${part(payload)}.`
    }
    if (fault === 'hs256') {
      // Signed with the client secret: a classic algorithm-confusion attempt.
      return new SignJWT(payload)
        .setProtectedHeader({ alg: 'HS256', kid: 'k1' })
        .sign(new TextEncoder().encode(CLIENT_SECRET))
    }
    const kid = fault === 'unknown-kid' ? 'k9' : mock.behaviour.rotated ? 'k2' : 'k1'
    const key = mock.behaviour.signWithForeignKey
      ? foreign.privateKey
      : mock.behaviour.rotated
        ? next.privateKey
        : privateKey
    return new SignJWT(payload).setProtectedHeader({ alg: 'RS256', kid }).sign(key)
  }

  function tokenSet(extra: Record<string, unknown>) {
    const refreshToken = `rt-${randomBytes(8).toString('hex')}`
    refreshTokens.add(refreshToken)
    return {
      access_token: `at-${randomBytes(8).toString('hex')}`,
      refresh_token: refreshToken,
      token_type: 'Bearer',
      expires_in: mock.behaviour.accessTokenTtlSec,
      ...extra,
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    mock.requests.push({ method: req.method ?? 'GET', path: url.pathname })

    if (url.pathname === '/.well-known/openid-configuration') {
      const doc: Record<string, unknown> = {
        issuer: MOCK_ISSUER,
        authorization_endpoint: `${MOCK_ISSUER}authorize`,
        token_endpoint: `${MOCK_ISSUER}oauth2/token`,
        jwks_uri: `${MOCK_ISSUER}.well-known/jwks.json`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        id_token_signing_alg_values_supported: ['RS256'],
      }
      if (mock.behaviour.endSession) doc.end_session_endpoint = `${MOCK_ISSUER}oidc/logout`
      return send(res, 200, doc)
    }

    if (url.pathname === '/.well-known/jwks.json') {
      return send(res, 200, { keys: mock.behaviour.rotated ? [jwk, jwk2] : [jwk] })
    }

    if (url.pathname === '/authorize' && req.method === 'GET') {
      const q = url.searchParams
      const redirectUri = q.get('redirect_uri')
      const state = q.get('state')
      const nonce = q.get('nonce')
      const challenge = q.get('code_challenge')
      if (
        q.get('response_type') !== 'code' ||
        q.get('client_id') !== CLIENT_ID ||
        q.get('code_challenge_method') !== 'S256' ||
        !redirectUri ||
        !state ||
        !nonce ||
        !challenge
      ) {
        return send(res, 400, { error: 'invalid_request' })
      }
      const code = `code-${randomBytes(12).toString('hex')}`
      codes.set(code, { clientId: CLIENT_ID, redirectUri, nonce, codeChallenge: challenge })
      const back = new URL(redirectUri)
      back.searchParams.set('code', code)
      back.searchParams.set('state', state)
      res.writeHead(302, { location: back.toString() })
      return void res.end()
    }

    if (url.pathname === '/oauth2/token' && req.method === 'POST') {
      const expected = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`
      if (req.headers.authorization !== expected) return send(res, 401, { error: 'invalid_client' })
      const form = new URLSearchParams(await readBody(req))
      const grant = form.get('grant_type') ?? ''
      mock.grants.push(grant)

      if (grant === 'authorization_code') {
        const code = form.get('code') ?? ''
        const pending = codes.get(code)
        codes.delete(code) // single use
        if (!pending) return send(res, 400, { error: 'invalid_grant' })
        if (form.get('redirect_uri') !== pending.redirectUri) {
          return send(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri' })
        }
        const verifier = form.get('code_verifier') ?? ''
        if (sha256url(verifier) !== pending.codeChallenge) {
          return send(res, 400, { error: 'invalid_grant', error_description: 'pkce' })
        }
        return send(res, 200, tokenSet({ id_token: await idToken(pending.nonce) }))
      }

      if (grant === 'refresh_token') {
        const token = form.get('refresh_token') ?? ''
        if (!refreshTokens.delete(token)) return send(res, 400, { error: 'invalid_grant' })
        return send(res, 200, tokenSet({}))
      }
      return send(res, 400, { error: 'unsupported_grant_type' })
    }

    send(res, 404, { error: 'not_found' })
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => send(res, 500, { error: String(err) }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  mock.url = `http://127.0.0.1:${port}`
  mock.close = () =>
    new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()))
      server.closeAllConnections()
    })
  return mock
}
