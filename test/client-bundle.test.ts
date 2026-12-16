import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The test app is built by the global setup. Whatever reaches dist/client is
// downloaded by every visitor: none of the server engine may be in it.
const DIST = fileURLToPath(new URL('./fixtures/app/dist/', import.meta.url))

function bundle(dir: string): string {
  const out: string[] = []
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry)
      if (statSync(full).isDirectory()) walk(full)
      else if (/\.(m?js)$/.test(entry)) out.push(readFileSync(full, 'utf8'))
    }
  }
  walk(dir)
  return out.join('\n')
}

// Strings that only exist in @ssojet/server-js, the server entry of this
// package, or TanStack Start's server runtime.
const SERVER_MARKERS = [
  'SSOJET_SESSION_ENCRYPTION_KEY',
  'SSOJET_CLIENT_SECRET',
  'ssojet-logout-csrf-v1',
  'Missing SSOJet configuration',
  '@ssojet/server-js',
  'x-tsr-serverfn',
  'AsyncLocalStorage',
]

describe('client bundle of the built TanStack Start app', () => {
  const client = bundle(join(DIST, 'client'))
  const server = bundle(join(DIST, 'server'))

  it('contains the client components (positive control)', () => {
    expect(client).toContain('data-ssojet')
    expect(client).toContain('/auth/logout')
  })

  it.each(SERVER_MARKERS)('has no %s, which the server bundle has', (marker) => {
    expect(server).toContain(marker)
    expect(client).not.toContain(marker)
  })
})
