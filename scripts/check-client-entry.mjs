#!/usr/bin/env node
// The client entry (`@ssojet/tanstack-start`) is bundled into the browser. It
// must expose its API and must never reach the server engine, TanStack Start's
// server runtime, or the server entry, through any chunk it imports.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIST = fileURLToPath(new URL('../dist/', import.meta.url))
const FORBIDDEN = [/@ssojet\/server-js/, /@tanstack\/react-start\/server/, /\.\/server\.js/]

const client = await import(join(DIST, 'index.js'))
const server = await import(join(DIST, 'server.js'))
const missing = []
for (const name of ['SSOJetProvider', 'SignInButton', 'SignOutButton', 'useUser', 'useSSOJet']) {
  if (typeof client[name] !== 'function') missing.push(`index.${name}`)
}
for (const name of ['redirectToLogin', 'loginUrl']) {
  if (typeof client[name] !== 'function') missing.push(`index.${name}`)
}
for (const name of [
  'createSSOJet',
  'claimEquals',
  'claimIncludes',
  'safeReturnTo',
  'toSessionUser',
]) {
  if (typeof server[name] !== 'function') missing.push(`server.${name}`)
}
if (missing.length > 0) {
  console.error(`FAIL: missing exports: ${missing.join(', ')}`)
  process.exit(1)
}

const seen = new Set()
function visit(file) {
  if (seen.has(file)) return
  seen.add(file)
  const source = readFileSync(file, 'utf8')
  for (const pattern of FORBIDDEN) {
    if (pattern.test(source)) {
      console.error(`FAIL: the client entry reaches ${pattern.source} through ${file}`)
      process.exit(1)
    }
  }
  for (const m of source.matchAll(/from\s*['"](\.\/[^'"]+)['"]/g)) {
    visit(join(dirname(file), m[1]))
  }
}
visit(join(DIST, 'index.js'))
console.log(
  `OK: both entry points load; the client entry (${seen.size} file(s)) imports no server code.`,
)
