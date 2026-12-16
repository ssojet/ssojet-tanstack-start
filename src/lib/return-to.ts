const MAX_RETURN_TO_LENGTH = 2048
const MAX_DECODE_ROUNDS = 4

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROL = /[\x00-\x1f\x7f]/

function isSafePath(value: string): boolean {
  if (value === '/') return true
  // One leading slash, then something that is neither a slash nor a backslash.
  if (!/^\/[^/\\]/.test(value)) return false
  if (value.includes('\\')) return false
  return !CONTROL.test(value)
}

/**
 * Decodes every `%XX` escape byte by byte. Unlike decodeURIComponent it never
 * throws, so a stray `%` cannot hide an encoded `//` elsewhere in the value.
 * The characters that matter here (`/`, `\`, controls) are all ASCII.
 */
function percentDecodeAscii(value: string): string {
  return value.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  )
}

/**
 * Confines a post-login or post-logout destination to a path on this app.
 *
 * Accepted: `/`, `/dashboard`, `/a/b?x=1#y`. Anything else becomes `fallback`:
 * absolute URLs (`https://evil.com`), protocol-relative (`//evil.com`),
 * backslash tricks (`/\evil.com`), control characters, and the percent-encoded
 * forms of all of them (`/%2F%2Fevil.com`, `/%5Cevil.com`, double encoding),
 * which some proxies and frameworks decode before redirecting.
 *
 * `@ssojet/server-js` applies its own check as well; this one is stricter.
 */
export function safeReturnTo(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string' || value === '' || value.length > MAX_RETURN_TO_LENGTH) {
    return fallback
  }
  let probe = value
  for (let round = 0; round < MAX_DECODE_ROUNDS; round++) {
    if (!isSafePath(probe)) return fallback
    const decoded = percentDecodeAscii(probe)
    if (decoded === probe) return value
    probe = decoded
  }
  // Still changing after several rounds of decoding: refuse rather than guess.
  return fallback
}
